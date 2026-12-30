// Everything printed here can come from a hostile repo: control characters could
// rewrite the terminal, and markup could forge parts of a Markdown report.

const HEADINGS = {
  open: 'When you open the folder in an editor or AI agent',
  shell: 'When you enter the folder in a terminal',
  install: 'When you install dependencies',
  git: 'When you use git',
  build: 'When you build, or an IDE loads the project',
};
const LABELS = { suspicious: 'SUSPICIOUS', runs: 'RUNS', note: 'note' };
const MAX_COMMAND = 300;

/** Make text safe to print on one line: invisible characters become visible. */
export function printable(text) {
  return String(text)
    .replace(/\r?\n/g, ' \u23CE ')
    .replace(/[ \t]{20,}/g, (s) => ` [${s.length} spaces] `)
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, (c) => `<U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}>`);
}

const shorten = (s) => (s.length > MAX_COMMAND ? `${s.slice(0, MAX_COMMAND)}... (${s.length} characters)` : s);
const count = (findings, level) => findings.filter((f) => f.level === level).length;

export function summary({ findings }) {
  const parts = [`${count(findings, 'suspicious')} suspicious`, `${count(findings, 'runs')} automatic`];
  const notes = count(findings, 'note');
  return [...parts, `${notes} ${notes === 1 ? 'note' : 'notes'}`].join(', ');
}

const signalText = (s, f) => `${s.file && s.file !== f.file ? `${s.file} ` : ''}${s.message}`;
const uniqueSignals = (f) => [...new Set(f.signals.map((s) => printable(signalText(s, f))))];

const CLOSING = 'This lists what starts by itself. It does not say the rest of the code is safe to run.';

export function toText(result, { color = false, all = false } = {}) {
  const paint = (code) => (s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const [bold, dim, red, yellow] = [paint(1), paint(2), paint('1;31'), paint(33)];
  const style = { suspicious: red, runs: yellow, note: dim };
  const out = ['', `${bold(printable(result.label))}  ${dim(`(${result.filesChecked} files)`)}`, ''];

  if (!result.findings.length) out.push('Nothing found that runs by itself.', '');
  else out.push(summary(result), '');

  const visible = result.findings.filter((f) => all || f.level !== 'note');
  for (const [trigger, heading] of Object.entries(HEADINGS)) {
    const group = visible.filter((f) => f.trigger === trigger);
    if (!group.length) continue;
    out.push(bold(heading), '');
    for (const f of group) {
      out.push(`  ${style[f.level](LABELS[f.level])}  ${printable(f.title)}  ${dim(`${printable(f.file)}:${f.line}`)}`);
      if (f.command && f.command !== f.file) out.push(`      runs   ${shorten(printable(f.command))}`);
      out.push(`      when   ${printable(f.when)}`);
      if (f.follows.length) out.push(`      loads  ${f.follows.slice(0, 5).map(printable).join(', ')}${f.follows.length > 5 ? ` and ${f.follows.length - 5} more` : ''}`);
      for (const s of uniqueSignals(f)) out.push(style[f.level === 'suspicious' ? 'suspicious' : 'note'](`      !      ${s}`));
      if (f.truncated) out.push('      !      loads more files than were checked: look at it by hand');
      out.push('');
    }
  }
  const hidden = result.findings.length - visible.length;
  if (hidden) out.push(dim(`${hidden} ${hidden === 1 ? 'note' : 'notes'} not shown: add --all to see them.`));
  for (const n of result.notes) out.push(dim(printable(n)));
  out.push(dim(CLOSING), '');
  return out.join('\n');
}

const code = (s) => {
  const text = shorten(printable(s)).replaceAll('|', '\\|');
  const fence = '`'.repeat(Math.max(0, ...(text.match(/`+/g) ?? []).map((t) => t.length)) + 1);
  return `${fence} ${text} ${fence}`;
};
const plain = (s) => printable(s).replace(/[\\`*_{}[\]<>()#+!|~@&:]/g, (c) => `&#${c.charCodeAt(0)};`);

export function toMarkdown(result) {
  const out = ['## What this repository runs by itself', '', `**${summary(result)}** in ${result.filesChecked} files.`, ''];
  for (const [trigger, heading] of Object.entries(HEADINGS)) {
    const group = result.findings.filter((f) => f.trigger === trigger);
    if (!group.length) continue;
    out.push(`### ${heading}`, '', '| | What | Where | Runs | Why look at it |', '|---|---|---|---|---|');
    for (const f of group) {
      const label = f.level === 'suspicious' ? `**${LABELS[f.level]}**` : LABELS[f.level];
      out.push(`| ${label} | ${plain(f.title)} | ${code(`${f.file}:${f.line}`)} | ${f.command ? code(f.command) : ''} | ${uniqueSignals(f).map(plain).join('<br>')} |`);
    }
    out.push('');
  }
  out.push(CLOSING, '');
  return out.join('\n');
}

export function toJson({ label, filesChecked, notes, findings }) {
  return JSON.stringify({ target: label, filesChecked, notes, findings }, null, 2);
}
