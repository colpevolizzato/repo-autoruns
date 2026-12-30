import { createHash } from 'node:crypto';
import path from 'node:path';
import { detectors } from './detectors.js';
import { parseJsonc } from './parse.js';
import { findSignals, isSuspicious, squeeze } from './signals.js';

export const LEVELS = ['suspicious', 'runs', 'note'];
export const TRIGGERS = ['open', 'shell', 'install', 'git', 'build'];

const MAX_FOLLOWED = 25;
const MAX_DEPTH = 4;
const CODE = /\.(?:[cm]?[jt]sx?|sh|bash|zsh|fish|ps1|psm1|bat|cmd|vbs|py|rb|pl|php|lua|gradle|kts|rs|go|exe|dll|so|dylib|bin|jar)$/i;
const ROOT_VARS = /\$\(git rev-parse --show-toplevel\)|\$\{?(?:workspaceFolder|workspaceRoot|containerWorkspaceFolder|localWorkspaceFolder|CLAUDE_PROJECT_DIR|GEMINI_PROJECT_DIR|CURSOR_PROJECT_DIR|PWD|INIT_CWD|MSBuildProjectDirectory|MSBuildThisFileDirectory)(?::-[^}]{0,200})?\}?|\$\((?:MSBuildProjectDirectory|MSBuildThisFileDirectory|ProjectDir|SolutionDir)\)|%(?:CD|CLAUDE_PROJECT_DIR)%/g;

const manifests = new WeakMap();
// Cached, because a big monorepo would otherwise parse the same package.json
// over and over.
function npmScripts(source, dir) {
  if (!manifests.has(source)) manifests.set(source, new Map());
  const cache = manifests.get(source);
  if (!cache.has(dir)) {
    let scripts;
    try {
      scripts = parseJsonc(source.read(source.find(path.posix.join(dir, 'package.json'))) ?? '').scripts;
    } catch {
      // no package.json, or a broken one (the detector complains about that)
    }
    cache.set(dir, scripts !== null && typeof scripts === 'object' ? scripts : {});
  }
  return cache.get(dir);
}

// Given a command (or the text of a script), guess which files in the repo it
// ends up running. It's a heuristic, not a real parser.
function references(source, text, dirs, file) {
  const found = new Set();
  const look = (ref) => {
    for (const dir of dirs) {
      for (const suffix of ['', '.js', '.mjs', '.cjs', '.ts', '.py', '/index.js', '/index.ts', '/__main__.py']) {
        const hit = source.find(path.posix.join(dir, ref + suffix));
        if (hit) return hit;
      }
    }
  };
  const ext = file ? path.posix.extname(file).toLowerCase() : '';
  if (/^\.[cm]?[jt]sx?$/.test(ext)) {
    for (const m of text.matchAll(/(?:\brequire\s*\(|\bfrom\b|\bimport\b\s*\(?|\b(?:exec|spawn|fork|execFile)(?:Sync)?\s*\(|\bnew\s+URL\s*\()\s*['"`]([^'"`\n]+)['"`]/g)) {
      for (const word of m[1].split(/\s+/)) {
        const hit = /[./\\]/.test(word) && look(word);
        if (hit && CODE.test(hit)) found.add(hit);
      }
    }
    return found;
  }

  const code = squeeze(file ? text.replace(/^[ \t]*(?:#|\/\/).*$/gm, '') : text);
  const calls = code.matchAll(/\b(?:npm|pnpm|yarn|bun)\s+(?:--?\S{1,200}\s+){0,10}(?:run(?:-script)?\s+)?([\w:.-]{1,200})/g);
  for (const script of new Set(Array.from(calls, (m) => m[1]))) {
    const dir = dirs.find((d) => typeof npmScripts(source, d)[script] === 'string');
    if (dir !== undefined) found.add({ script, command: npmScripts(source, dir)[script], dir });
  }
  for (const m of code.matchAll(/\bpython[\d.]{0,10}\s+-m\s+([\w.]+)/g)) {
    const hit = look(m[1].replaceAll('.', '/'));
    if (hit) found.add(hit);
  }
  for (const raw of new Set(code.replace(ROOT_VARS, '.').split(/[\s"'`;|&()<>=,]+/))) {
    const word = raw.replaceAll('\\', '/').replace(/^\.\/\//, './');
    if (!word || word.startsWith('-') || word.includes('://')) continue;
    const hit = look(word);
    // If a command names a file we follow it whatever the extension says (that
    // "font" might be javascript). Inside a script we only follow code.
    if (hit && (CODE.test(hit) || !path.posix.extname(hit) || (!file && !/\.(?:json|ya?ml|toml|md|lock)$/i.test(hit)))) found.add(hit);
  }
  return found;
}

// Look for warning signs in the command, then in every file it leads to.
function inspect(source, command, base, cwd, include, follow) {
  const signals = command ? findSignals(command) : [];
  const files = new Set();
  const seenScripts = new Set();
  let truncated = false;

  const visitFile = (file, depth) => {
    if (files.has(file)) return;
    if (files.size >= MAX_FOLLOWED || depth > MAX_DEPTH) {
      truncated = true;
      return;
    }
    files.add(file);
    const text = source.read(file);
    if (text === null) return;
    if (text.includes('\0')) {
      signals.push({ id: 'binary', strength: 'weak', message: 'is a compiled program, not readable code', file });
      return;
    }
    signals.push(...findSignals(text, file));
    visitRefs(references(source, text, [path.posix.dirname(file), base], file), depth + 1);
  };
  const visitRefs = (refs, depth) => {
    for (const ref of refs) {
      if (typeof ref === 'string') visitFile(ref, depth);
      else if (!seenScripts.has(`${ref.dir}:${ref.script}`)) {
        seenScripts.add(`${ref.dir}:${ref.script}`);
        signals.push(...findSignals(ref.command).map((s) => ({ ...s, file: `package.json script "${ref.script}"` })));
        if (depth <= MAX_DEPTH) visitRefs(references(source, ref.command, [ref.dir]), depth + 1);
        else truncated = true;
      }
    }
  };

  for (const f of include) {
    const hit = source.find(f) ?? source.find(path.posix.join(base, f));
    if (hit) visitFile(hit, 1);
  }
  if (follow && command) {
    const workdir = cwd ? path.posix.join(base, String(cwd).replace(ROOT_VARS, '.').replaceAll('\\', '/')) : base;
    visitRefs(references(source, command, [workdir, base, '']), 1);
  }
  return { signals, files: [...files], truncated };
}

function hasWorkspaces(source) {
  if (source.find('pnpm-workspace.yaml')) return true;
  try {
    return Boolean(parseJsonc(source.read(source.find('package.json')) ?? '').workspaces);
  } catch {
    return false;
  }
}

// The main entry point.
export function scan(source) {
  const findings = [];
  const workspaces = hasWorkspaces(source);

  for (const file of source.paths) {
    const lower = file.toLowerCase();
    for (const { match, run } of detectors) {
      const m = match.exec(lower);
      if (!m) continue;
      const base = file.slice(0, m.index);
      const text = source.read(file);

      const add = ({ id, trigger, title, command = '', when, needle, line, level = 'runs', cwd, follow = true, include = [], signals = [], root = false }) => {
        const seen = inspect(source, command, base, cwd, include, follow);
        const all = [...signals, ...seen.signals];
        let nested = Boolean(base) && !root;
        if (id === 'npm-script' && workspaces) nested = false; // installed along with the root
        if (isSuspicious(all)) level = 'suspicious';
        else if (nested) level = 'note';
        if (!line && needle && text) {
          const at = [needle, needle.replace(/^"(.*)"$/, '$1')].map((n) => text.indexOf(n)).find((n) => n !== -1) ?? -1;
          if (at !== -1) line = text.slice(0, at).split('\n').length;
        }
        const hash = createHash('sha256').update(JSON.stringify([id, file, title, command]));
        for (const f of seen.files) hash.update(`\0${f}\0${source.read(f) ?? ''}`);
        findings.push({
          id, level, trigger, title, file, line: line ?? 1, command,
          when: nested ? `${when} - only when you use "${base}" as the project folder` : when,
          signals: all.map(({ id: signal, message, file: where }) => ({ id: signal, message, ...(where && { file: where }) })),
          follows: seen.files.filter((f) => f !== file),
          ...(seen.truncated && { truncated: true }),
          fingerprint: hash.digest('hex').slice(0, 32),
        });
      };

      const unreadable = (reason) => {
        const signals = text ? findSignals(text) : [];
        findings.push({
          id: 'unreadable', level: isSuspicious(signals) ? 'suspicious' : 'runs', trigger: 'open', title: 'Could not understand this file: check it by hand', file, line: 1, command: '',
          when: `Unknown (${reason}). Some tools accept broken files and run them anyway`,
          signals: signals.map(({ id, message }) => ({ id, message })), follows: [],
          fingerprint: createHash('sha256').update(JSON.stringify(['unreadable', file, text])).digest('hex').slice(0, 32),
        });
      };

      if (text === null) unreadable('the file cannot be read');
      else {
        try {
          run({ path: file, base, text, add, exists: (p) => Boolean(source.find(path.posix.join(base, p.replace(ROOT_VARS, '.')))) });
        } catch (e) {
          if (text.trim()) unreadable(e.message.split('\n')[0]);
        }
      }
    }
  }

  findings.sort(
    (a, b) =>
      TRIGGERS.indexOf(a.trigger) - TRIGGERS.indexOf(b.trigger) ||
      LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) ||
      a.file.split('/').length - b.file.split('/').length ||
      (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line),
  );
  return { label: source.label, filesChecked: source.paths.length, notes: source.notes, findings };
}

// Used to decide the exit code.
export function reaches(findings, failOn) {
  return failOn !== 'never' && findings.some((f) => LEVELS.indexOf(f.level) <= LEVELS.indexOf(failOn));
}
