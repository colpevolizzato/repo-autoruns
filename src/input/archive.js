// Reading a .tar without unpacking it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readAt, SourceError } from './source.js';

const IN_MEMORY = 1024 * 1024 * 1024;

// Archive contents: in memory up to a point, then appended to one scratch file
// that is removed when we exit. They are never unpacked as real files.
class Store extends Map {
  constructor() {
    super();
    this.held = 0;
    this.spill = null;
    this.end = 0;
  }

  add(name, body) {
    if (this.held + body.length <= IN_MEMORY) {
      this.held += body.length;
      return super.set(name, body);
    }
    if (!this.spill) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-autoruns-blob-'));
      this.spill = fs.openSync(path.join(dir, 'blob'), 'w+');
      process.once('exit', () => {
        fs.closeSync(this.spill);
        fs.rmSync(dir, { recursive: true, force: true });
      });
    }
    fs.writeSync(this.spill, body, 0, body.length, this.end);
    super.set(name, { at: this.end, length: body.length });
    this.end += body.length;
  }

  buffer(name) {
    const entry = super.get(name);
    if (entry === undefined) return null;
    return Buffer.isBuffer(entry) ? entry : readAt(this.spill, entry.at, entry.length);
  }
}

// tiny tar reader, not worth a dependency.
// github wraps everything in one top folder, drop it
export async function readTar(stream) {
  const files = new Store();
  const links = [];
  let pending = Buffer.alloc(0);
  let entry = null; // { name, size, padded, seen, chunks, type, link }
  let override = {};

  const finish = () => {
    const body = Buffer.concat(entry.chunks);
    if (entry.type === 'x') {
      // pax: "<len> <key>=<value>\n", len counts itself too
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
      if (rel && entry.type === '0') files.add(rel, body);
      if (rel && entry.type === '2') links.push([rel, entry.link]);
      override = {};
    }
    entry = null;
  };

  for await (const chunk of stream) {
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
      const wanted = entry.size - entry.seen;
      if (wanted > 0) entry.chunks.push(Buffer.from(pending.subarray(0, Math.min(take, wanted))));
      entry.seen += take;
      pending = pending.subarray(take);
      if (entry.seen < entry.padded) break;
      finish();
    }
  }
  if (entry || pending.length) throw new SourceError('the archive is cut short');

  // symlinks, same as with folders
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
