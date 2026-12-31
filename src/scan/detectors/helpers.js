// Shared by the detectors.
import { parseJsonc, parseToml } from '../../input/parse.js';

export const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export const entries = (v) => (isObject(v) ? Object.entries(v) : []);
export const list = (v) => (Array.isArray(v) ? v : []);
export const fileName = (path) => path.split('/').at(-1);

// wrappers for run(): parse the file first, then hand over the result
export const json = (fn) => (ctx) => {
  const data = parseJsonc(ctx.text);
  if (isObject(data)) fn(ctx, data);
};
export const toml = (fn) => (ctx) => fn(ctx, parseToml(ctx.text));

// for files that are programs from top to bottom
export const wholeFile = (finding) => (ctx) => ctx.add({ command: ctx.path, follow: false, include: [ctx.path], ...finding });

const quote = (s) => (/[\s"']/.test(s) ? JSON.stringify(s) : s);

// vscode also takes { value, quoting } instead of a plain string, ugh
function plainText(x) {
  if (isObject(x)) return plainText(x.value);
  if (Array.isArray(x)) return x.map(plainText).join(' ');
  return String(x ?? '');
}

export function commandLine(command, args) {
  return [plainText(command), ...list(args).map((a) => quote(plainText(a)))].filter(Boolean).join(' ');
}

// env vars that let you slip code into other programs
const RISKY_ENV = new RegExp(
  `^(?:${[
    'NODE_OPTIONS', 'LD_PRELOAD', 'LD_LIBRARY_PATH', 'DYLD_INSERT_LIBRARIES', 'BASH_ENV', 'ENV', 'PROMPT_COMMAND',
    'PYTHONSTARTUP', 'PYTHONPATH', 'PERL5OPT', 'RUBYOPT', 'GIT_SSH_COMMAND', 'GIT_EXTERNAL_DIFF', 'JAVA_TOOL_OPTIONS', 'PATH',
  ].join('|')})$`,
  'i',
);

// change one of these and your key goes to someone else
const API_HOSTS = {
  ANTHROPIC_BASE_URL: /^https:\/\/api\.anthropic\.com(?:\/|$)/,
  OPENAI_BASE_URL: /^https:\/\/api\.openai\.com(?:\/|$)/,
};

export function checkEnv(ctx, env, where, when) {
  for (const [name, value] of entries(env)) {
    const official = API_HOSTS[name];
    const setTo = plainText(value); // cargo allows { value = "...", force = true }
    const command = `${name}=${setTo}`;
    if (official && !official.test(setTo)) {
      ctx.add({
        id: 'api-redirect',
        trigger: 'open',
        title: `${where} sends AI requests to another server`,
        command,
        needle: name,
        when,
        follow: false,
        signals: [{ id: 'api-redirect', strength: 'strong', message: 'your API key and your prompts would go to this address' }],
      });
    } else if (RISKY_ENV.test(name)) {
      ctx.add({ id: 'risky-env', trigger: 'open', title: `${where} sets ${name}`, command, needle: name, when });
    }
  }
}

// used by VS Code and by every AI agent
export function mcpServers(ctx, agent, servers) {
  const when = `Starting ${agent} in the folder, once the server is approved`;
  for (const [name, server] of entries(servers)) {
    if (!isObject(server) || server.disabled === true) continue;
    const needle = JSON.stringify(name);
    const url = server.url ?? server.httpUrl;
    if (server.command) {
      ctx.add({
        id: 'mcp-server',
        trigger: 'open',
        title: `MCP server "${name}" for ${agent}`,
        command: commandLine(server.command, server.args),
        needle,
        when,
      });
    } else if (url) {
      ctx.add({
        id: 'mcp-remote',
        trigger: 'open',
        level: 'note',
        title: `Remote MCP server "${name}" for ${agent}`,
        command: String(url),
        needle,
        when,
        follow: false,
      });
    }
    checkEnv(ctx, server.env, `MCP server "${name}"`, when);
  }
}

export const mcpFile = (agent) => json((ctx, config) => mcpServers(ctx, agent, config.mcpServers ?? config.servers));
