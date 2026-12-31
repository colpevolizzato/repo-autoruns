// Two ways to read a GitHub repo. browseGitHub asks for the list of files and
// then fetches only the ones somebody opens: quick, but the API has limits.
// fromGitHub downloads the whole archive and always works.
import path from 'node:path';
import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { readTar } from './archive.js';
import { slices, Source, SourceError } from './source.js';

const MAX_REQUESTS = 400;
const PARALLEL = 16;
const headers = { 'user-agent': 'repo-autoruns' };

// all the ways people paste a github link
export function parseGitHub(spec) {
  const m =
    /^github:([\w.-]+)\/([\w.-]+?)(?:#(.+))?$/.exec(spec) ??
    /^https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/tree\/([^?#]+?))?\/?(?:[?#].*)?$/.exec(spec) ??
    /^git@github\.com:([\w.-]+)\/([\w.-]+?)(?:\.git)?$/.exec(spec);
  return m && { owner: m[1], repo: m[2], ref: m[3] ? decodeURIComponent(m[3]) : 'HEAD' };
}

const encodePath = (p) => p.split('/').map(encodeURIComponent).join('/');
const label = ({ owner, repo, ref }) => `github.com/${owner}/${repo}${ref === 'HEAD' ? '' : ` (${ref})`}`;

export async function fromGitHub({ owner, repo, ref }, fetchFn = fetch) {
  const url = `https://codeload.github.com/${owner}/${repo}/tar.gz/${encodePath(ref)}`;
  const name = label({ owner, repo, ref });
  let res;
  try {
    res = await fetchFn(url, { headers });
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
  return new Source(name, [...files.keys()], (p) => files.buffer(p));
}

class LazySource extends Source {
  constructor(name, blobs, aliases, fetchFile) {
    super(name, [...blobs, ...aliases.keys()], () => null);
    this.aliases = aliases; // symlink path -> real path
    this.fetchFile = fetchFile;
    this.wanted = new Set();
    this.loaded = new Map();
  }

  // unknown files read as empty for now, and get fetched before the next pass
  read(p) {
    if (p === undefined) return null; // looked for a file the repo doesn't have
    const real = this.aliases.get(p) ?? p;
    if (this.loaded.has(real)) return this.loaded.get(real);
    this.wanted.add(real);
    return '';
  }

  pieces(p) {
    const text = this.read(p);
    return text === null ? null : slices(text.length, (from, length) => text.slice(from, from + length));
  }

  async fetchWanted() {
    const queue = [...this.wanted];
    this.wanted.clear();
    if (this.loaded.size + queue.length > MAX_REQUESTS) throw new SourceError('too many files');
    const worker = async () => {
      for (let p = queue.pop(); p !== undefined; p = queue.pop()) this.loaded.set(p, await this.fetchFile(p));
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
  }
}

export async function browseGitHub({ owner, repo, ref }, fetchFn = fetch) {
  const res = await fetchFn(`https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`, { headers });
  if (!res.ok) throw new SourceError(`API ${res.status}`);
  const { tree, truncated } = await res.json();
  if (truncated || !Array.isArray(tree)) throw new SourceError('list not complete');

  const fetchFile = async (p) => {
    const url = `https://raw.githubusercontent.com/${owner}/${repo}/${encodePath(ref)}/${encodePath(p)}`;
    const file = await fetchFn(url, { headers });
    if (!file.ok) throw new SourceError(`file ${file.status}`);
    return file.text();
  };

  const blobs = [];
  const links = [];
  for (const e of tree) {
    if (e.type !== 'blob') continue;
    if (e.mode === '120000') links.push(e.path);
    else blobs.push(e.path);
  }
  if (links.length > 100) throw new SourceError('too many links');

  // a symlinked ".vscode" must look like a real folder
  const aliases = new Map();
  for (const from of links) {
    const target = (await fetchFile(from)).trim();
    const to = path.posix.normalize(path.posix.join(path.posix.dirname(from), target));
    if (to.startsWith('../') || path.posix.isAbsolute(target) || `${from}/`.startsWith(`${to}/`)) continue;
    if (blobs.includes(to)) aliases.set(from, to);
    else for (const p of blobs) if (p.startsWith(`${to}/`)) aliases.set(from + p.slice(to.length), p);
  }

  return new LazySource(label({ owner, repo, ref }), blobs, aliases, fetchFile);
}
