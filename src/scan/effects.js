// What a command or a script seems to do, just from reading it. Nothing is run,
// so things can slip through: an empty list means "couldn't tell", not "harmless".
//
// Same rule as signals.js: every repetition in a regex has a limit.
import path from 'node:path';
import { squeeze, withoutComments } from './signals.js';

export const EFFECTS = ['starts', 'opens', 'contacts', 'network', 'installs', 'reads', 'writes', 'deletes', 'env'];
const MAX_PER_TYPE = 6;

const JS = /^\.[cm]?[jt]sx?$/;
const SHELL = new Set(['', '.sh', '.bash', '.zsh', '.ps1', '.psm1', '.bat', '.cmd', '.envrc']);
const BUILTINS = new Set(['', '""', 'cd', 'echo', 'printf', 'export', 'set', 'unset', 'test', 'if', 'then', 'else', 'elif', 'fi', 'for', 'while', 'do', 'done', 'case', 'esac', 'exit', 'return', 'true', 'false', 'sleep', 'read', 'local', 'shift', 'function', 'rem', 'param']);

const QUOTED = String.raw`\s?\(\s?\[?\s?['"\x60]([^'"\x60\n]{1,200})['"\x60]`;
const call = (names, flags = 'g') => new RegExp(`(?:${names})${QUOTED}`, flags);

const CODE_RULES = [
  ['reads', call(String.raw`\b(?:readFile|readFileSync|createReadStream|readdir|readdirSync)`)],
  ['writes', call(String.raw`\b(?:writeFile|writeFileSync|appendFile|appendFileSync|createWriteStream)`)],
  ['deletes', call(String.raw`\b(?:unlink|unlinkSync|rmSync|rmdirSync|rimraf|shutil\.rmtree|os\.remove|fs\.rm)`)],
  ['starts', call(String.raw`(?<![.\w])exec|\b(?:execSync|execFile|execFileSync|spawn|spawnSync|os\.system|subprocess\.(?:run|Popen|call|check_output))`)],
];
// same calls when the name is built at run time
const COMPUTED_RULES = [
  ['writes', /\b(?:writeFile|writeFileSync|appendFileSync|createWriteStream)\s?\(\s?[A-Za-z_$]/],
  ['deletes', /\b(?:unlinkSync|rmSync|rmdirSync|rimraf|rmtree|os\.remove|fs\.rm)\s?\(\s?[A-Za-z_$]/],
  ['starts', /(?:\b(?:execSync|execFileSync|spawnSync|spawn)|(?<![.\w])exec)\s?\(\s?[A-Za-z_$]/],
];

const URL_RE = /\b(?:https?|wss?|ftp):\/\/[^\s'"`<>()\\{}|,;]{1,200}/g;
const NETWORK = /\bfetch\s?\(\s?[^)\s]|\bhttps?\.(?:get|request)\s?\(|\baxios\b|\brequests\.(?:get|post)\s?\(|\burlopen\s?\(|\bnet\.connect\s?\(|(?:^|[\s;&|(])(?:curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\s/im;
const ENV_RE = /\bprocess\.env(?:\.|\[\s?['"])([A-Za-z_]\w{0,60})|\bos\.(?:environ(?:\.get\(|\[)|getenv\()\s?['"]([A-Za-z_]\w{0,60})|\$env:([A-Za-z_]\w{0,60})/g;

function shellEffects(text, add) {
  // hide quoted text first, or "node -e 'a; b'" would look like two programs
  const bare = text.replace(/"[^"\n]{0,2000}"|'[^'\n]{0,2000}'/g, '""');
  for (const segment of bare.split(/&&|\|\||[;|\n&]/, 400)) {
    const words = segment.trim().replace(/^(?:(?:if|then|else|do|sudo|env|exec|nohup|time)\s+|[A-Za-z_]\w{0,60}=\S{0,200}\s+){0,8}/, '').split(' ');
    const program = words[0].split(/[\\/]/).pop();
    if (/^[\w@+][\w@.+-]{0,60}$/.test(program) && !BUILTINS.has(program.toLowerCase()) && !words[0].endsWith(':')) add('starts', program);
  }

  for (const m of text.matchAll(/\b(?:(?:npm|pnpm|yarn|bun)\s+(?:install|i|add|ci)|pip3?\s+install|(?:apt|apt-get|brew|cargo|gem|go)\s+install)\b([^\n;&|"']{0,200})/g)) {
    add('installs', m[1].split(' ').filter((w) => w && !w.startsWith('-')).join(' '));
  }
  for (const m of text.matchAll(/(?:^|[;&|]\s?)(?:rm|rmdir|del|Remove-Item)\s+(?:[-/]\w{1,30}\s+){0,5}([^\s;&|]{1,200})/gim)) add('deletes', m[1]);
  for (const m of text.matchAll(/(?:^|[;&|]\s?)(?:cat|type|Get-Content)\s+([^\s;&|<>-][^\s;&|<>]{0,200})/gim)) add('reads', m[1]);
  for (const m of bare.matchAll(/(?:>>?|\btee\s|\b(?:Set-Content|Out-File)\s)\s?([^\s;&|<>="()]{1,200})/g)) {
    if (!/^(?:\/dev\/null|nul|\$null|&\d)$/i.test(m[1])) add('writes', m[1]);
  }
  for (const m of text.matchAll(/(?:^|[;&|]\s?)(?:start|xdg-open|open|Start-Process|explorer)\s+(?:""\s+)?([^\s;&|]{1,200})/gim)) add('opens', m[1]);
}

/** Leave `file` out when the text is a command line. Returns [{ type, target, file? }]. */
export function findEffects(text, file) {
  const found = new Map();
  const counts = {};
  const add = (type, target = '') => {
    const clean = String(target).trim().slice(0, 120);
    const key = `${type}\0${clean}`;
    if (found.has(key) || (counts[type] = (counts[type] ?? 0) + 1) > MAX_PER_TYPE) return;
    found.set(key, { type, target: clean, ...(file && { file }) });
  };

  const ext = file ? path.posix.extname(file).toLowerCase() : '';
  const code = squeeze(file ? withoutComments(text, file) : text);
  const isShell = !file || SHELL.has(ext);

  if (isShell) shellEffects(code, add);
  else {
    for (const [type, re] of CODE_RULES) for (const m of code.matchAll(re)) add(type, m[1]);
    for (const [type, re] of COMPUTED_RULES) if (!counts[type] && re.test(code)) add(type);
    if (ext === '.py') for (const m of code.matchAll(/\bopen\s?\(\s?['"]([^'"\n]{1,200})['"](\s?,\s?['"][wax])?/g)) add(m[2] ? 'writes' : 'reads', m[1]);
    if (!JS.test(ext) && /(?:^|\n)\s?(?:#!|Exec\b)/.test(code)) shellEffects(code, add);
  }

  for (const m of code.matchAll(URL_RE)) add('contacts', m[0].replace(/[.:]$/, ''));
  if (!counts.contacts && NETWORK.test(code)) add('network');
  for (const m of code.matchAll(ENV_RE)) add('env', m[1] ?? m[2] ?? m[3]);
  if (/\bwebbrowser\.open\b/.test(code)) add('opens', 'web browser');

  return [...found.values()];
}
