// Small, dependency-free parsers for the config formats we need to read.

/** Parse JSON with comments, trailing commas and a BOM, as editors accept it. */
export function parseJsonc(text) {
  let out = '';
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? text.length : end + 2;
      out += ' ';
    } else if (c === ',') {
      // Drop the comma when only whitespace and comments separate it from a closer.
      const rest = /^(?:\s|\/\/[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*/.exec(text.slice(i + 1, i + 5000))[0];
      const next = text[i + 1 + rest.length];
      if (next !== '}' && next !== ']') out += c;
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return JSON.parse(out);
}

/**
 * Parse the subset of TOML used by tool configs: tables, arrays of tables,
 * dotted and quoted keys, strings, arrays and inline tables. Numbers, booleans
 * and dates come back as raw strings, except true/false. Throws on bad input.
 */
export function parseToml(text) {
  const root = Object.create(null);
  let table = root;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;

  const fail = (msg) => {
    throw new Error(`TOML: ${msg} at line ${text.slice(0, i).split('\n').length}`);
  };
  const skip = (newlines) => {
    for (;;) {
      const c = text[i];
      if (c === ' ' || c === '\t' || c === '\r' || (newlines && c === '\n')) i++;
      else if (c === '#') while (i < text.length && text[i] !== '\n') i++;
      else return;
    }
  };
  const escapes = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', e: '\x1b', '"': '"', '\\': '\\' };
  const string = () => {
    const q = text[i];
    const multi = text.startsWith(q.repeat(3), i);
    const close = multi ? q.repeat(3) : q;
    i += close.length;
    if (multi && text[i] === '\r') i++;
    if (multi && text[i] === '\n') i++;
    let s = '';
    while (!text.startsWith(close, i)) {
      if (i >= text.length || (!multi && text[i] === '\n')) fail('unterminated string');
      if (q === '"' && text[i] === '\\') {
        const e = text[i + 1];
        const hexLength = { x: 2, u: 4, U: 8 }[e];
        if (hexLength) {
          const code = parseInt(text.slice(i + 2, i + 2 + hexLength), 16);
          if (!(code <= 0x10ffff)) fail('bad escape');
          s += String.fromCodePoint(code);
          i += 2 + hexLength;
        } else if (e in escapes) {
          s += escapes[e];
          i += 2;
        } else if (multi && /\s/.test(e)) {
          i++;
          while (/\s/.test(text[i] ?? '')) i++;
        } else fail('bad escape');
      } else s += text[i++];
    }
    i += close.length;
    // A multiline string may end with up to two extra quotes.
    while (multi && text[i] === q) s += text[i++];
    return s;
  };
  const key = () => {
    const parts = [];
    for (;;) {
      skip(false);
      if (text[i] === '"' || text[i] === "'") parts.push(string());
      else {
        const m = /^[\w-]+/.exec(text.slice(i, i + 256));
        if (!m) fail('expected a key');
        parts.push(m[0]);
        i += m[0].length;
      }
      skip(false);
      if (text[i] !== '.') return parts;
      i++;
    }
  };
  const descend = (from, parts) => {
    let t = from;
    for (const p of parts) {
      t[p] ??= Object.create(null);
      t = Array.isArray(t[p]) ? t[p].at(-1) : t[p];
      if (t === null || typeof t !== 'object') fail(`"${p}" is not a table`);
    }
    return t;
  };
  const assign = (target) => {
    const parts = key();
    if (text[i] !== '=') fail('expected "="');
    i++;
    skip(false);
    descend(target, parts.slice(0, -1))[parts.at(-1)] = value();
  };
  const value = () => {
    const c = text[i];
    if (c === '"' || c === "'") return string();
    if (c === '[') {
      const arr = [];
      i++;
      for (skip(true); text[i] !== ']'; skip(true)) {
        if (i >= text.length) fail('unterminated array');
        arr.push(value());
        skip(true);
        if (text[i] === ',') i++;
        else if (text[i] !== ']') fail('expected "," or "]"');
      }
      i++;
      return arr;
    }
    if (c === '{') {
      const obj = Object.create(null);
      i++;
      for (skip(true); text[i] !== '}'; skip(true)) {
        if (i >= text.length) fail('unterminated inline table');
        assign(obj);
        skip(true);
        if (text[i] === ',') i++;
        else if (text[i] !== '}') fail('expected "," or "}"');
      }
      i++;
      return obj;
    }
    const m = /^[^\s,\]}#]+/.exec(text.slice(i, i + 256));
    if (!m) fail('expected a value');
    i += m[0].length;
    return m[0] === 'true' ? true : m[0] === 'false' ? false : m[0];
  };

  for (skip(true); i < text.length; skip(true)) {
    if (text[i] === '[') {
      const isArray = text[i + 1] === '[';
      i += isArray ? 2 : 1;
      const parts = key();
      if (!text.startsWith(isArray ? ']]' : ']', i)) fail('expected "]"');
      i += isArray ? 2 : 1;
      if (isArray) {
        const parent = descend(root, parts.slice(0, -1));
        const list = (parent[parts.at(-1)] ??= []);
        if (!Array.isArray(list)) fail('not an array of tables');
        list.push((table = Object.create(null)));
      } else table = descend(root, parts);
    } else assign(table);
    skip(false);
    if (i < text.length && text[i] !== '\n') fail('unexpected text');
  }
  return root;
}

/** Parse git's INI dialect into [{ key: 'section.sub.name', value, line }]. */
export function parseGitConfig(text) {
  const entries = [];
  let section = '';
  const lines = text.split(/\r?\n/);
  for (let n = 0; n < lines.length; n++) {
    const line = n + 1;
    let s = lines[n].trim();
    const head = /^\[\s*([\w.-]+)(?:\s+"((?:[^"\\]|\\.)*)")?\s*\]/.exec(s);
    if (head) {
      section = head[1].toLowerCase() + (head[2] !== undefined ? `.${head[2]}` : '');
      s = s.slice(head[0].length).trim();
    }
    if (s.endsWith('\\')) {
      const parts = [s];
      while (parts.at(-1).endsWith('\\') && n + 1 < lines.length) parts.push(lines[++n].trim());
      s = parts.map((p) => p.replace(/\\$/, '')).join('');
    }
    const kv = /^([A-Za-z][\w-]*)\s*(?:=\s*(.*))?$/.exec(s);
    if (kv) {
      const raw = kv[2] ?? 'true';
      const value = raw.replace(/^"(.*)"$/, '$1').replace(/\\(["\\])/g, '$1');
      entries.push({ key: `${section}.${kv[1].toLowerCase()}`, value, line });
    }
  }
  return entries;
}
