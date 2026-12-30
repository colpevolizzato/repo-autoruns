// The things that make a command look dodgy.
//
// Careful when touching these regexes: someone can write a file on purpose to
// make them crawl. That happened in testing, a scan just hung. So every
// repetition has an upper limit.
import path from 'node:path';

const DOWNLOADER = String.raw`(?:curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)\b`;
const INTERPRETER = String.raw`(?:sudo\s+)?(?:env\s+)?(?:\S{0,100}\/)?(?:sh|bash|zsh|dash|node|bun|deno|python[\d.]*|perl|ruby|php|osascript|iex|invoke-expression|cmd|pwsh|powershell)(?:\.exe)?\b`;
const DATA_FILE = 'woff2?|ttf|otf|eot|png|jpe?g|gif|svg|ico|webp|bmp|css|txt|md|json|map|pdf|mp[34]|dat|log|lock|csv';

const PATTERNS = [
  ['download-and-run', 'strong', 'downloads code and runs it straight away', [
    new RegExp(`${DOWNLOADER}[^\\n;]{0,1000}\\|\\s*${INTERPRETER}`, 'i'),
    new RegExp(`(?:\\b(?:sh|bash|zsh)\\b|\\beval\\b|\\bsource\\b|\\biex\\b)[^\\n;]{0,1000}(?:<\\(|\\$\\(|\`|\\()\\s*${DOWNLOADER}`, 'i'),
  ]],
  ['runs-data-file', 'strong', 'runs a file whose type is not code (a font, an image, a text file...)', [
    new RegExp(String.raw`(?:^|[\s;&|"'/\\])(?:node|bun|python[\d.]*|bash|sh|zsh|pwsh|powershell|perl|ruby|php)(?:\.exe)?["']?\s+(?:--?[\w-]{1,40}(?:=\S{1,200})?\s+){0,10}["']?[^\s"'()]{1,300}\.(?:${DATA_FILE})(?=$|[\s;&|"'])`, 'i'),
  ]],
  ['decode-and-run', 'strong', 'decodes hidden code and runs it', [
    new RegExp(`base64\\s+(?:-d|-D|--decode)\\b[^\\n;]{0,1000}\\|\\s*${INTERPRETER}`),
    /\b(?:eval|Function|exec|runInThisContext|runInNewContext)\s*\(\s*(?:atob|Buffer\.from|base64\.|zlib\.|codecs\.|bytes\.fromhex|__import__|String\.fromCharCode)/,
    /\b(?:powershell|pwsh)(?:\.exe)?\b[^\n]{0,1000}\s-e(?:nc|ncodedcommand|c)?\s+["']?[A-Za-z0-9+/=]{20,}/i,
    /\[(?:System\.)?Convert\]::FromBase64String[\s\S]{0,300}(?:\biex\b|Invoke-Expression)/i,
  ]],
  ['raw-ip', 'strong', 'contacts a server by its bare IP address', [
    /\b(?:https?|ftp|wss?|tcp):\/\/(?!127\.|0\.0\.0\.0|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.)\d{1,3}(?:\.\d{1,3}){3}\b/i,
  ]],
  ['network', 'weak', 'uses the network', [
    new RegExp(`(?:^|[\\s;&|(\`"'])${DOWNLOADER}`, 'im'),
    /\bfetch\s*\(\s*[^)\s]|\bhttps?\.(?:get|request)\s*\(|\baxios\b|\brequests\.(?:get|post)\s*\(|\burllib\.request\b|\burlopen\s*\(|\bDownloadString\b|\bnet\.connect\s*\(|\/dev\/tcp\//,
  ]],
  ['throwaway-host', 'weak', 'talks to a paste, tunnel, link-shortener or webhook service', [
    /\b(?:pastebin\.com|paste\.ee|rentry\.co|hastebin\.\w{2,10}|jsonkeeper\.com|npoint\.io|mocki\.io|[\w-]{1,63}\.vercel\.app|[\w-]{1,63}\.ngrok(?:-free)?\.(?:io|app|dev)|[\w-]{1,63}\.trycloudflare\.com|[\w-]{1,63}\.workers\.dev|bit\.ly|tinyurl\.com|webhook\.site|transfer\.sh|discord(?:app)?\.com\/api\/webhooks|api\.telegram\.org)\b/i,
  ]],
  ['dynamic-code', 'weak', 'builds code at run time', [/(?<![.\w])eval\s*\(|\bnew\s+Function\s*\(/]],
  ['secrets', 'weak', 'touches places where keys, tokens or wallets are kept', [
    /\.ssh\/|\bid_(?:rsa|ed25519)\b|\.aws\/credentials|\.config\/gcloud|\.kube\/config|\.docker\/config\.json|(?:~|HOME\}?|homedir\(\))[^\n]{0,20}\.npmrc|login\.keychain|Local Extension Settings|\.config\/solana|wallet\.dat|\.git-credentials/i,
    /JSON\.stringify\(\s*process\.env\s*\)|(?:^|[\s;&|(])(?:printenv|env)\s*\|/m,
  ]],
  ['hidden', 'weak', 'hides its window or its output, or stays alive in the background', [
    /-w(?:indowstyle)?\s+hidden\b|\bwindowsHide\s*:\s*(?:true|!0)|\bdetached\s*:\s*(?:true|!0)|\bnohup\b|\bCREATE_NO_WINDOW\b/i,
    />\s*\/dev\/null\s+2>&1\s*&(?!&)/,
  ]],
];

// The English, Scottish and Welsh flag emoji are built from the same invisible
// characters we're hunting, so strip those three out first.
const tagged = (s) => String.fromCodePoint(...[...s].map((c) => 0xe0000 + c.charCodeAt(0)), 0xe007f);
const FLAGS = new RegExp(`\u{1F3F4}(?:${['gbeng', 'gbsct', 'gbwls'].map(tagged).join('|')})`, 'gu');

const INVISIBLE = [
  [/[\u{E0000}-\u{E007F}]{2,}/u, 'contains text written in invisible Unicode "tag" characters'],
  [/[\u202D\u202E]/, 'contains characters that reverse how text is displayed'],
  [/[\u200B\u2060\u2063\u2064\uFEFF]{4,}|(?:[\u200B-\u200D\u2060-\u2064]){8,}/, 'contains a run of invisible characters'],
];

export function hiddenText(original) {
  const text = original.replace(FLAGS, '');
  for (const [re, message] of INVISIBLE) {
    const m = re.exec(text);
    if (m) return { id: 'invisible-text', strength: 'strong', message, line: text.slice(0, m.index).split('\n').length };
  }
  return null;
}

const HASH_COMMENTS = new Set(['.sh', '.bash', '.zsh', '.py', '.rb', '.pl', '.ps1', '.yml', '.yaml', '.toml', '']);
const SLASH_COMMENTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.jsx', '.tsx', '.rs', '.go', '.php', '.gradle', '.kts', '.java']);

// A comment saying "# curl ... | sh" isn't a threat. We only strip comments in
// languages we recognise, since elsewhere "#" might well be code.
function withoutComments(text, file) {
  const ext = path.posix.extname(file).toLowerCase();
  if (HASH_COMMENTS.has(ext)) return text.replace(/^[ \t]*#.*$/gm, '');
  if (SLASH_COMMENTS.has(ext)) return text.replace(/^[ \t]*(?:\/\/.*|\*(?!.*\*\/).*)$/gm, '');
  return text;
}

// Squash long runs of spaces and newlines, otherwise "\s+" gets expensive.
export const squeeze = (text) => text.replace(/\s{2,}/g, (s) => (s.includes('\n') ? '\n' : ' '));

// Pass a file name when the text is a script, leave it out for a command line.
export function findSignals(text, file) {
  const found = [];
  const add = (id, strength, message) => found.push({ id, strength, message, ...(file && { file }) });
  const code = squeeze(file ? withoutComments(text, file) : text);
  for (const [id, strength, message, regexes] of PATTERNS) {
    // inside JS, "node data.json" is usually just a string in an error message
    if (id === 'runs-data-file' && file && !HASH_COMMENTS.has(path.posix.extname(file).toLowerCase())) continue;
    if (regexes.some((re) => re.test(code))) add(id, strength, message);
  }
  if (/\S[ \t]{150,}\S/.test(text)) add('padding', 'strong', 'pushes code off the screen with a long run of spaces');
  if ((code.match(/\b_0x[0-9a-f]{4,}\b/g) ?? []).length >= 10) add('obfuscated', 'strong', 'is obfuscated');
  if (/[A-Za-z0-9+/]{800,}/.test(code)) add('blob', 'weak', 'carries a large encoded block');
  const hidden = hiddenText(text);
  if (hidden) add(hidden.id, hidden.strength, hidden.message);
  return found;
}

// On their own, "hidden" and "dynamic-code" show up in loads of normal build
// scripts. They only matter next to one of these.
const CHANNELS = new Set(['network', 'throwaway-host', 'secrets', 'blob', 'binary']);

// One strong signal is enough. Weak ones have to show up together in the same
// file: at first we added them up across all files, and VS Code itself got
// flagged because of an eval() in one place and something else in another.
export function isSuspicious(signals) {
  if (signals.some((s) => s.strength === 'strong')) return true;
  const places = new Set(signals.map((s) => s.file));
  return [...places].some((place) => {
    const ids = new Set(signals.filter((s) => !s.file || s.file === place).map((s) => s.id));
    return ids.size >= 2 && [...ids].some((id) => CHANNELS.has(id));
  });
}
