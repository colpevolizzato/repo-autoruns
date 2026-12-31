// From a command to everything it ends up running: the scripts it names, the
// npm scripts it calls, and the files those load in turn.
import { createHash } from 'node:crypto';
import path from 'node:path';
import { parseJsonc } from '../input/parse.js';
import { EFFECTS, findEffects } from './effects.js';
import { findSignals, squeeze } from './signals.js';

const MAX_FILES = 25;
const MAX_DEPTH = 4;
const MAX_EFFECTS = 40;

const CODE = /\.(?:[cm]?[jt]sx?|sh|bash|zsh|fish|ps1|psm1|bat|cmd|vbs|py|rb|pl|php|lua|gradle|kts|rs|go|exe|dll|so|dylib|bin|jar)$/i;
const CONFIG = /\.(?:json|ya?ml|toml|md|lock)$/i;
const JAVASCRIPT = /\.[cm]?[jt]sx?$/i;
const SUFFIXES = ['', '.js', '.mjs', '.cjs', '.ts', '.py', '/index.js', '/index.ts', '/__main__.py'];

// the many ways to write "the project folder"
const FOLDER_NAMES = [
  'workspaceFolder', 'workspaceRoot', 'containerWorkspaceFolder', 'localWorkspaceFolder', 'CLAUDE_PROJECT_DIR',
  'GEMINI_PROJECT_DIR', 'CURSOR_PROJECT_DIR', 'PWD', 'INIT_CWD', 'MSBuildProjectDirectory', 'MSBuildThisFileDirectory',
].join('|');
const ROOT_VARS = new RegExp(
  [
    String.raw`\$\(git rev-parse --show-toplevel\)`,
    String.raw`\$\{?(?:${FOLDER_NAMES})(?::-[^}]{0,200})?\}?`,
    String.raw`\$\((?:MSBuildProjectDirectory|MSBuildThisFileDirectory|ProjectDir|SolutionDir)\)`,
    '%(?:CD|CLAUDE_PROJECT_DIR)%',
  ].join('|'),
  'g',
);
export const resolveRoot = (text) => text.replace(ROOT_VARS, '.');

const JS_LOADS = /(?:\brequire\s*\(|\bfrom\b|\bimport\b\s*\(?|\b(?:exec|spawn|fork|execFile)(?:Sync)?\s*\(|\bnew\s+URL\s*\()\s*['"`]([^'"`\n]+)['"`]/g;
const NPM_RUN = /\b(?:npm|pnpm|yarn|bun)\s+(?:--?\S{1,200}\s+){0,10}(?:run(?:-script)?\s+)?([\w:.-]{1,200})/g;
const PYTHON_MODULE = /\bpython[\d.]{0,10}\s+-m\s+([\w.]+)/g;

const effectKey = (e) => `${e.type}\0${e.target}`;

/** One per scan: remembers every file it has already read. */
export class Follower {
  constructor(source) {
    this.source = source;
    this.scripts = new Map();
    this.files = new Map();
    this.refs = new Map();
  }

  /**
   * Check a command, then whatever it pulls in.
   * `base` is the project folder, `include` lists files to check anyway, and
   * without `follow` the command is just a setting, not something to run.
   */
  inspect({ command, base, cwd, include, follow }) {
    const signals = command ? findSignals(command) : [];
    const effects = command && follow ? findEffects(command) : [];
    const files = new Set();
    const seenScripts = new Set();
    let truncated = false;

    const visitFile = (file, depth) => {
      if (files.has(file)) return;
      if (files.size >= MAX_FILES || depth > MAX_DEPTH) {
        truncated = true;
        return;
      }
      files.add(file);
      const info = this.fileInfo(file);
      signals.push(...info.signals);
      effects.push(...info.effects);
      if (info.readable) visitAll(this.fileRefs(file, base), depth + 1);
    };

    const visitScript = ({ dir, script, command: line }, depth) => {
      const key = `${dir}:${script}`;
      if (seenScripts.has(key)) return;
      seenScripts.add(key);
      const file = `package.json script "${script}"`;
      signals.push(...findSignals(line).map((s) => ({ ...s, file })));
      effects.push(...findEffects(line).map((e) => ({ ...e, file })));
      if (depth <= MAX_DEPTH) visitAll(this.references(line, [dir]), depth + 1);
      else truncated = true;
    };

    const visitAll = (refs, depth) => {
      for (const ref of refs) {
        if (typeof ref === 'string') visitFile(ref, depth);
        else visitScript(ref, depth);
      }
    };

    for (const name of include) {
      const file = this.source.find(name) ?? this.source.find(path.posix.join(base, name));
      if (file) visitFile(file, 1);
    }
    if (follow && command) {
      const workdir = cwd ? path.posix.join(base, resolveRoot(String(cwd)).replaceAll('\\', '/')) : base;
      visitAll(this.references(command, [workdir, base, '']), 1);
    }

    return { signals, does: tidy(effects), files: [...files], truncated };
  }

  /** What a file looks like, without following it. */
  fileInfo(file) {
    let info = this.files.get(file);
    if (!info) this.files.set(file, (info = this.examine(file)));
    return info;
  }

  examine(file) {
    const pieces = this.source.pieces(file);
    const hash = createHash('sha256');
    const signals = new Map();
    const effects = new Map();
    let binary;
    for (const text of pieces ?? []) {
      hash.update(text);
      binary ??= text.includes('\0'); // the first piece is enough to tell
      if (binary) continue;
      for (const s of findSignals(text, file)) signals.set(s.id, s);
      for (const e of findEffects(text, file)) effects.set(effectKey(e), e);
    }
    if (binary) signals.set('binary', { id: 'binary', strength: 'weak', message: 'is a compiled program, not readable code', file });
    return {
      readable: pieces !== null && !binary,
      signals: [...signals.values()],
      effects: [...effects.values()].slice(0, 60),
      digest: hash.digest('hex'),
    };
  }

  fileRefs(file, base) {
    const key = `${base}\0${file}`;
    let refs = this.refs.get(key);
    if (!refs) {
      refs = new Set();
      for (const text of this.source.pieces(file) ?? []) {
        for (const ref of this.references(text, [path.posix.dirname(file), base], file)) refs.add(ref);
      }
      this.refs.set(key, refs);
    }
    return refs;
  }

  // Which repo files does this command (or script, when there's a file) run?
  // Best guess, not a real shell parser.
  references(text, dirs, file) {
    return file && JAVASCRIPT.test(file) ? this.jsReferences(text, dirs) : this.shellReferences(text, dirs, file);
  }

  jsReferences(text, dirs) {
    const found = new Set();
    for (const [, target] of text.matchAll(JS_LOADS)) {
      for (const word of target.split(/\s+/)) {
        const hit = /[./\\]/.test(word) && this.look(word, dirs);
        if (hit && CODE.test(hit)) found.add(hit);
      }
    }
    return found;
  }

  shellReferences(text, dirs, file) {
    const found = new Set();
    const code = squeeze(file ? text.replace(/^[ \t]*(?:#|\/\/).*$/gm, '') : text);

    for (const script of new Set(Array.from(code.matchAll(NPM_RUN), (m) => m[1]))) {
      const dir = dirs.find((d) => typeof this.npmScripts(d)[script] === 'string');
      if (dir !== undefined) found.add({ script, command: this.npmScripts(dir)[script], dir });
    }
    for (const [, module] of code.matchAll(PYTHON_MODULE)) {
      const hit = this.look(module.replaceAll('.', '/'), dirs);
      if (hit) found.add(hit);
    }
    for (const raw of new Set(resolveRoot(code).split(/[\s"'`;|&()<>=,]+/))) {
      const word = raw.replaceAll('\\', '/').replace(/^\.\/\//, './');
      if (!word || word.startsWith('-') || word.includes('://')) continue;
      const hit = this.look(word, dirs);
      if (!hit) continue;
      // in a command follow any file, that "font" may well be javascript.
      // inside scripts only follow actual code
      const worthIt = CODE.test(hit) || !path.posix.extname(hit) || (!file && !CONFIG.test(hit));
      if (worthIt) found.add(hit);
    }
    return found;
  }

  look(name, dirs) {
    for (const dir of dirs) {
      for (const suffix of SUFFIXES) {
        const hit = this.source.find(path.posix.join(dir, name + suffix));
        if (hit) return hit;
      }
    }
    return undefined;
  }

  npmScripts(dir) {
    let scripts = this.scripts.get(dir);
    if (!scripts) {
      try {
        const manifest = this.source.find(path.posix.join(dir, 'package.json'));
        scripts = manifest && parseJsonc(this.source.read(manifest) ?? '').scripts;
      } catch {
        // broken, the package.json check already complains
      }
      scripts = typeof scripts === 'object' && scripts !== null ? scripts : {};
      this.scripts.set(dir, scripts);
    }
    return scripts;
  }
}

// no repeats, in the order the report shows them
function tidy(effects) {
  const unique = new Map();
  for (const e of effects) if (!unique.has(effectKey(e))) unique.set(effectKey(e), e);
  return [...unique.values()].sort((a, b) => EFFECTS.indexOf(a.type) - EFFECTS.indexOf(b.type)).slice(0, MAX_EFFECTS);
}
