// Reading a folder on this computer.
import fs from 'node:fs';
import path from 'node:path';
import { MAX_TEXT, readAt, slices, Source, SourceError } from './source.js';

const SKIP_DIRS = new Set(['node_modules', '.git', '.hg', '.svn', '.venv', 'venv', '__pycache__']);

export function fromDirectory(dir) {
  let root;
  try {
    root = fs.realpathSync(dir);
    if (!fs.statSync(root).isDirectory()) throw new Error('not a folder');
  } catch {
    throw new SourceError(`Not a folder: ${dir}`);
  }
  const paths = [];
  const skipped = new Set();
  const unreadable = [];
  const inside = (real) => real === root || real.startsWith(root.endsWith(path.sep) ? root : root + path.sep);

  const walk = (abs, rel, ancestors) => {
    let entries;
    try {
      entries = fs.readdirSync(abs, { withFileTypes: true });
    } catch {
      unreadable.push(rel);
      return;
    }
    for (const e of entries) {
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      let childAbs = path.join(abs, e.name);
      let isDir = e.isDirectory();
      let isFile = e.isFile();
      if (e.isSymbolicLink()) {
        // .vscode can be a symlink so follow it, just never out of the folder
        try {
          childAbs = fs.realpathSync(childAbs);
          if (!inside(childAbs)) continue;
          const st = fs.statSync(childAbs);
          isDir = st.isDirectory();
          isFile = st.isFile();
        } catch {
          continue;
        }
        if (ancestors.includes(childAbs)) continue;
      }
      if (isDir) {
        const lower = e.name.toLowerCase();
        if (lower === '.git') {
          if (fs.existsSync(path.join(childAbs, 'config'))) paths.push(`${childRel}/config`);
          const hooks = path.join(childAbs, 'hooks');
          if (fs.existsSync(hooks)) walk(hooks, `${childRel}/hooks`, [...ancestors, childAbs]);
        } else if (SKIP_DIRS.has(lower)) skipped.add(e.name);
        else walk(childAbs, childRel, [...ancestors, childAbs]);
      } else if (isFile) paths.push(childRel);
    }
  };
  walk(root, '', [root]);

  const notes = [];
  if (skipped.size) notes.push(`Not scanned: ${[...skipped].sort().join(', ')} (installed code, not part of the project).`);
  if (unreadable.length) notes.push(`Could not read ${unreadable.length} folder(s), first one: ${unreadable[0]}`);

  return new FolderSource(dir, paths, notes, (p) => {
    try {
      const real = fs.realpathSync(path.join(root, p));
      return inside(real) ? { fd: fs.openSync(real, 'r'), size: fs.statSync(real).size } : null;
    } catch {
      return null;
    }
  });
}

class FolderSource extends Source {
  constructor(label, paths, notes, open) {
    super(label, paths, (p) => {
      const file = open(p);
      if (!file) return null;
      try {
        // one byte over the limit is enough for read() to refuse it
        return readAt(file.fd, 0, Math.min(file.size, MAX_TEXT + 1));
      } catch {
        return null;
      } finally {
        fs.closeSync(file.fd);
      }
    }, notes);
    this.open = open;
  }

  // reads one piece at a time, so a 10 GB file costs no more memory than a small one
  pieces(p) {
    const file = this.open(p);
    if (!file) return null;
    return (function* () {
      try {
        yield* slices(file.size, (from, length) => readAt(file.fd, from, Math.max(0, Math.min(length, file.size - from))).toString('utf8'));
      } finally {
        fs.closeSync(file.fd);
      }
    })();
  }
}
