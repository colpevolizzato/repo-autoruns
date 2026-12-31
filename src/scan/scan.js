// Goes through the files, asks the detectors what would run, and turns the
// answers into findings.
import { createHash } from 'node:crypto';
import path from 'node:path';
import { parseJsonc } from '../input/parse.js';
import { detectors, mayRun } from './detectors/index.js';
import { Follower, resolveRoot } from './follow.js';
import { findSignals, isSuspicious } from './signals.js';

export const LEVELS = ['suspicious', 'runs', 'note'];
export const TRIGGERS = ['open', 'shell', 'install', 'git', 'build'];

/** Scan a source and return { label, filesChecked, notes, findings }. */
export function scan(source) {
  const follower = new Follower(source);
  const workspaces = hasWorkspaces(source);
  const findings = [];

  for (const file of source.paths) {
    const lower = file.toLowerCase();
    if (!mayRun(lower)) continue;
    const text = source.read(file);

    for (const { match, run } of detectors) {
      const m = match.exec(lower);
      if (!m) continue;
      if (text === null) {
        findings.push(unreadable(file, text, 'the file cannot be read'));
        continue;
      }
      const base = file.slice(0, m.index);
      try {
        run({
          path: file,
          base,
          text,
          exists: (name) => source.find(path.posix.join(base, resolveRoot(name))) !== undefined,
          add: (found) => findings.push(toFinding(found, { file, base, text, follower, workspaces })),
        });
      } catch (e) {
        if (text.trim()) findings.push(unreadable(file, text, e.message.split('\n')[0]));
      }
    }
  }

  findings.sort(byImportance);
  return { label: source.label, filesChecked: source.paths.length, notes: source.notes, findings };
}

/** Is any finding at or above this level? "never" matches nothing. */
export function reaches(findings, failOn) {
  return failOn !== 'never' && findings.some((f) => LEVELS.indexOf(f.level) <= LEVELS.indexOf(failOn));
}

// What a detector may pass to add():
//   id, trigger, title, when   what it is and when it runs
//   command, cwd               the command line, and where it starts from
//   needle or line             where to point in the file
//   level                      'note' for things that need one more step
//   follow: false              the command is a setting, don't look for scripts in it
//   include                    files to check besides the command
//   signals                    warnings the detector already knows about
//   root: true                 counts even inside a subfolder
function toFinding(found, { file, base, text, follower, workspaces }) {
  const { id, trigger, title, command = '', when, cwd, follow = true, include = [] } = found;
  const seen = follower.inspect({ command, base, cwd, include, follow });
  const signals = [...(found.signals ?? []), ...seen.signals];

  // workspace packages are installed along with the root
  const nested = base !== '' && !found.root && !(id === 'npm-script' && workspaces);
  let level = found.level ?? 'runs';
  if (isSuspicious(signals)) level = 'suspicious';
  else if (nested) level = 'note';

  const contents = seen.files.map((f) => `\0${f}\0${follower.fileInfo(f).digest}`);
  return {
    id,
    level,
    trigger,
    title,
    file,
    line: found.line ?? lineOf(text, found.needle),
    command,
    when: nested ? `${when} - only when you use "${base}" as the project folder` : when,
    signals: signals.map(publicSignal),
    follows: seen.files.filter((f) => f !== file),
    does: seen.does,
    ...(seen.truncated && { truncated: true }),
    // changes when the command changes, or any script it loads
    fingerprint: fingerprint(JSON.stringify([id, file, title, command]), ...contents),
  };
}

// broken configs are never skipped: the tool that reads them may be less picky
function unreadable(file, text, reason) {
  const signals = text ? findSignals(text) : [];
  return {
    id: 'unreadable',
    level: isSuspicious(signals) ? 'suspicious' : 'runs',
    trigger: 'open',
    title: 'Could not understand this file: check it by hand',
    file,
    line: 1,
    command: '',
    when: `Unknown (${reason}). Some tools accept broken files and run them anyway`,
    signals: signals.map(publicSignal),
    follows: [],
    does: [],
    fingerprint: fingerprint(JSON.stringify(['unreadable', file, text])),
  };
}

const publicSignal = ({ id, message, file }) => ({ id, message, ...(file && { file }) });

function fingerprint(...parts) {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part);
  return hash.digest('hex').slice(0, 32);
}

function lineOf(text, needle) {
  if (!needle) return 1;
  // TOML keys have no quotes around them
  for (const wanted of [needle, needle.replace(/^"(.*)"$/, '$1')]) {
    const at = text.indexOf(wanted);
    if (at !== -1) return text.slice(0, at).split('\n').length;
  }
  return 1;
}

function hasWorkspaces(source) {
  if (source.find('pnpm-workspace.yaml')) return true;
  const manifest = source.find('package.json');
  if (!manifest) return false;
  try {
    return Boolean(parseJsonc(source.read(manifest) ?? '').workspaces);
  } catch {
    return false;
  }
}

function byImportance(a, b) {
  return (
    TRIGGERS.indexOf(a.trigger) - TRIGGERS.indexOf(b.trigger) ||
    LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) ||
    a.file.split('/').length - b.file.split('/').length ||
    (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line)
  );
}
