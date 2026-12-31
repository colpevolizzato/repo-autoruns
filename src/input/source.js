// A list of paths plus a way to read them: folder, GitHub, or a fake one in tests.
import fs from 'node:fs';
import path from 'node:path';

const PIECE = 8 * 1024 * 1024;
const OVERLAP = 4096; // longer than any regex match
export const MAX_TEXT = 256 * 1024 * 1024; // configs are parsed whole

export class SourceError extends Error {}

export class Source {
  constructor(label, paths, readFn, notes = []) {
    this.label = label;
    this.paths = paths;
    this.notes = notes;
    this.readFn = readFn;
    this.cache = new Map();
    // Windows and Mac ignore case, so .VSCode/Tasks.json works too
    this.byLower = new Map(paths.map((p) => [p.toLowerCase(), p]));
  }

  find(p) {
    const norm = path.posix.normalize(p.replaceAll('\\', '/')).replace(/^\.\//, '');
    return norm.startsWith('../') ? undefined : this.byLower.get(norm.toLowerCase());
  }

  // null if unreadable or way too big for a config (the scan reports it)
  read(p) {
    if (this.cache.has(p)) return this.cache.get(p);
    const buf = this.readFn(p);
    const text = buf === null || buf.length > MAX_TEXT ? null : buf.toString('utf8');
    if (text === null || text.length < PIECE) this.cache.set(p, text);
    return text;
  }

  // any size, in overlapping pieces
  pieces(p) {
    const buf = this.readFn(p);
    return buf === null ? null : slices(buf.length, (from, length) => buf.toString('utf8', from, from + length));
  }
}

export function* slices(size, get) {
  let from = 0;
  do {
    yield get(from, PIECE + OVERLAP);
    from += PIECE;
  } while (from < size);
}

export function fromObject(files, label = 'test') {
  return new Source(label, Object.keys(files), (p) => Buffer.from(files[p]));
}

// readSync can return less than you asked for
export function readAt(fd, position, length) {
  const buf = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const got = fs.readSync(fd, buf, done, length - done, position + done);
    if (!got) break;
    done += got;
  }
  return buf.subarray(0, done);
}
