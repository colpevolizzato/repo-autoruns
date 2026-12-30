// Where files come from: a folder on disk, a GitHub archive kept in memory, or
// a plain object (used by the tests). Nothing here executes or writes anything.
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';

const MAX_FILE = 2 * 1024 * 1024;
const MAX_TOTAL = 1024 * 1024 * 1024;
const SKIP_DIRS = new Set(['node_modules', '.git', '.hg', '.svn', '.venv', 'venv', '__pycache__']);

export class SourceError extends Error {}

class Source {
  constructor(label, paths, readFn, notes = []) {
    this.label = label;
    this.paths = paths;
    this.notes = notes;
    this.readFn = readFn;
    this.cache = new Map();
    // Windows and macOS match file names without regard to case, so ".VSCode"
    // works there as ".vscode": look everything up in lower case.
    this.byLower = new Map(paths.map((p) => [p.toLowerCase(), p]));
  }

  /** The real path for a repo-relative path, or undefined when it is not there. */
  find(p) {
    const norm = path.posix.normalize(p.replaceAll('\\', '/')).replace(/^\.\//, '');
    return norm.startsWith('../') ? undefined : this.byLower.get(norm.toLowerCase());
  }

  /** File content as text (first 2 MB), or null when it can't be read. */
  read(p) {
    if (!this.cache.has(p)) {
      const buf = this.readFn(p);
      this.cache.set(p, buf === null ? null : buf.toString('utf8'));
    }
    return this.cache.get(p);
  }
}

export function fromObject(files, label = 'test') {
  return new Source(label, Object.keys(files), (p) => Buffer.from(files[p]).subarray(0, MAX_FILE));
}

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
        // Follow links only while they stay in the folder: ".vscode" can be one.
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

  return new Source(dir, paths, (p) => {
    let fd;
    try {
      const real = fs.realpathSync(path.join(root, p));
      if (!inside(real)) return null;
      fd = fs.openSync(real, 'r');
      const buf = Buffer.alloc(Math.min(fs.fstatSync(fd).size, MAX_FILE));
      return buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, 0));
    } catch {
      return null;
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }, notes);
}

/** Recognise github:owner/repo[#ref] and https://github.com/owner/repo[/tree/ref]. */
export function parseGitHub(spec) {
  const m =
    /^github:([\w.-]+)\/([\w.-]+?)(?:#(.+))?$/.exec(spec) ??
    /^https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/tree\/([^?#]+?))?\/?(?:[?#].*)?$/.exec(spec) ??
    /^git@github\.com:([\w.-]+)\/([\w.-]+?)(?:\.git)?$/.exec(spec);
  return m && { owner: m[1], repo: m[2], ref: m[3] ? decodeURIComponent(m[3]) : 'HEAD' };
}

export async function fromGitHub({ owner, repo, ref }, fetchFn = fetch) {
  const encodedRef = ref.split('/').map(encodeURIComponent).join('/');
  const url = `https://codeload.github.com/${owner}/${repo}/tar.gz/${encodedRef}`;
  const name = `github.com/${owner}/${repo}${ref === 'HEAD' ? '' : ` (${ref})`}`;
  let res;
  try {
    res = await fetchFn(url, { headers: { 'user-agent': 'repo-autoruns' } });
  } catch (e) {
    throw new SourceError(`Could not reach GitHub: ${e.cause?.message ?? e.message}`);
  }
  if (res.status === 404) throw new SourceError(`${name} not found. It may be private, or the branch may not exist.`);
  if (!res.ok) throw new SourceError(`GitHub answered ${res.status} for ${name}.`);
  let files;
  try {
    files = await readTar(Readable.fromWeb(res.body).compose(createGunzip()));
  } catch (e) {
    if (e instanceof SourceError) throw e;
    // "terminated" is what fetch says when the connection drops halfway.
    if (e.message === 'terminated') throw new SourceError(`The download of ${name} was interrupted. Try again, or clone the repo and scan the folder.`);
    throw new SourceError(`Could not read the archive of ${name}: ${e.message}`);
  }
  return new Source(name, [...files.keys()], (p) => files.get(p) ?? null);
}

/** Read a tar stream into Map(path without the top folder -> Buffer). */
export async function readTar(stream) {
  const files = new Map();
  const links = [];
  let pending = Buffer.alloc(0);
  let entry = null; // { name, size, padded, seen, chunks, type, link }
  let override = {};
  let total = 0;

  const finish = () => {
    const body = Buffer.concat(entry.chunks);
    if (entry.type === 'x') {
      // pax records: "<length> <key>=<value>\n", the length counting itself.
      for (let at = 0; at < body.length; ) {
        const space = body.indexOf(0x20, at);
        const len = parseInt(body.toString('latin1', at, space), 10);
        if (space === -1 || !(len > 0)) break;
        const record = body.toString('utf8', space + 1, at + len - 1);
        const eq = record.indexOf('=');
        if (record.slice(0, eq) === 'path') override.name = record.slice(eq + 1);
        if (record.slice(0, eq) === 'linkpath') override.link = record.slice(eq + 1);
        at += len;
      }
    } else if (entry.type === 'L') override.name = body.toString('utf8').replace(/\0.*$/s, '');
    else if (entry.type === 'K') override.link = body.toString('utf8').replace(/\0.*$/s, '');
    else if (entry.type !== 'g') {
      const rel = entry.name.split('/').slice(1).join('/');
      if (rel && entry.type === '0') files.set(rel, body);
      if (rel && entry.type === '2') links.push([rel, entry.link]);
      override = {};
    }
    entry = null;
  };

  for await (const chunk of stream) {
    total += chunk.length;
    if (total > MAX_TOTAL) throw new SourceError('The repository is larger than 1 GB unpacked: clone it and scan the folder.');
    pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    for (;;) {
      if (!entry) {
        if (pending.length < 512) break;
        const h = pending.subarray(0, 512);
        pending = pending.subarray(512);
        if (h[0] === 0) continue; // end-of-archive padding
        const str = (from, len) => h.toString('utf8', from, from + len).replace(/\0.*$/s, '');
        const size = parseInt(str(124, 12).trim() || '0', 8);
        if (!Number.isFinite(size)) throw new SourceError('damaged tar header');
        const prefix = str(257, 5) === 'ustar' ? str(345, 155) : '';
        entry = {
          name: override.name ?? (prefix ? `${prefix}/${str(0, 100)}` : str(0, 100)),
          link: override.link ?? str(157, 100),
          type: str(156, 1) || '0',
          size,
          padded: Math.ceil(size / 512) * 512,
          seen: 0,
          chunks: [],
        };
      }
      const take = Math.min(pending.length, entry.padded - entry.seen);
      const wanted = Math.min(entry.size, MAX_FILE) - entry.seen;
      if (wanted > 0) entry.chunks.push(Buffer.from(pending.subarray(0, Math.min(take, wanted))));
      entry.seen += take;
      pending = pending.subarray(take);
      if (entry.seen < entry.padded) break;
      finish();
    }
  }
  if (entry || pending.length) throw new SourceError('the archive is cut short');

  // Make symlinks inside the repo look like the files they point to.
  for (const [from, target] of links) {
    const to = path.posix.normalize(path.posix.join(path.posix.dirname(from), target));
    if (to.startsWith('../') || path.posix.isAbsolute(target)) continue;
    if (files.has(to)) files.set(from, files.get(to));
    else if (!`${from}/`.startsWith(`${to}/`)) {
      const under = to === '.' ? [] : [...files.keys()].filter((p) => p.startsWith(`${to}/`));
      for (const p of under) files.set(from + p.slice(to.length), files.get(p));
    }
  }
  return files;
}
