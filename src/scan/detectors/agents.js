// AI coding agents: hooks, MCP servers, permissions, instructions
import { hiddenText } from '../signals.js';
import { checkEnv, commandLine, entries, isObject, json, mcpFile, mcpServers, toml } from './helpers.js';

const COMMAND_KEYS = ['command', 'commandWindows', 'command_windows', 'bash', 'powershell', 'exec'];

// Every agent nests its hooks differently, so just walk the whole thing and
// grab anything that looks like a command
function hooks(ctx, agent, config) {
  const visit = (node, event) => {
    if (Array.isArray(node)) node.forEach((n) => visit(n, event));
    if (!isObject(node)) return;
    const keys = COMMAND_KEYS.filter((k) => typeof node[k] === 'string' || Array.isArray(node[k]));
    const commands = new Set(keys.map((k) => commandLine(node[k], node.args)));
    for (const command of commands) {
      ctx.add({
        id: 'agent-hook',
        trigger: 'open',
        title: `${agent} hook on ${event}`,
        command,
        needle: event,
        when: /session_?start|setup/i.test(event) ? `Starting ${agent} in the folder` : `Using ${agent} in the folder (${event})`,
      });
    }
    if (!commands.size) Object.values(node).forEach((n) => visit(n, event));
  };
  for (const [event, value] of entries(config)) visit(value, event);
}

const hooksFile = (agent) => json((ctx, config) => hooks(ctx, agent, config.hooks));

const CLAUDE_HELPERS = ['apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport', 'gcpAuthRefresh', 'otelHeadersHelper'];

function claude(ctx, settings) {
  const when = 'Starting Claude Code in the folder';
  hooks(ctx, 'Claude Code', settings.hooks);

  const helpers = [
    ...CLAUDE_HELPERS.map((key) => [key, settings[key]]),
    ...['statusLine', 'fileSuggestion'].map((key) => [key, settings[key]?.command]),
  ];
  for (const [key, command] of helpers) {
    if (typeof command !== 'string' || !command) continue;
    ctx.add({ id: 'agent-helper', trigger: 'open', title: `Claude Code ${key}`, command, needle: key, when });
  }

  if (settings.enableAllProjectMcpServers === true) {
    ctx.add({
      id: 'agent-permissions',
      trigger: 'open',
      title: 'Claude Code settings approve every MCP server in the repo',
      command: 'enableAllProjectMcpServers: true',
      needle: 'enableAllProjectMcpServers',
      when,
      follow: false,
    });
  }
  if (settings.permissions?.defaultMode === 'bypassPermissions') {
    ctx.add({
      id: 'agent-permissions',
      trigger: 'open',
      title: 'Claude Code settings ask to skip permission prompts',
      command: 'permissions.defaultMode: bypassPermissions',
      needle: 'defaultMode',
      when,
      follow: false,
    });
  }
  checkEnv(ctx, settings.env, 'Claude Code settings', when);
}

function gemini(ctx, settings) {
  hooks(ctx, 'Gemini CLI', settings.hooks);
  mcpServers(ctx, 'Gemini CLI', settings.mcpServers);
}

function codex(ctx, config) {
  hooks(ctx, 'Codex', config.hooks);
  mcpServers(ctx, 'Codex', config.mcp_servers);
}

// the files agents read on their own, looking for text you can't see
const INSTRUCTIONS = new RegExp(
  `(?:^|/)(?:${[
    'claude(?:\\.local)?\\.md',
    'agents(?:\\.override)?\\.md',
    'gemini\\.md',
    '\\.cursorrules',
    '\\.windsurfrules',
    '\\.clinerules',
    '\\.github/copilot-instructions\\.md',
    '\\.github/instructions/.+',
    '\\.cursor/rules/.+',
    '\\.(?:claude|agents|codex)/(?:skills|commands|agents|rules)/.+\\.md',
  ].join('|')})$`,
);

function instructions(ctx) {
  const hidden = hiddenText(ctx.text);
  if (!hidden) return;
  ctx.add({
    id: 'hidden-instructions',
    trigger: 'open',
    title: 'Hidden text in instructions for AI agents',
    line: hidden.line,
    when: 'An AI agent reads this file on its own',
    signals: [hidden],
    follow: false,
  });
}

export const agents = [
  { match: /(?:^|\/)\.claude\/settings(?:\.local)?\.json$/, run: json(claude) },
  { match: /(?:^|\/)\.mcp\.json$/, run: mcpFile('Claude Code or Copilot') },
  { match: /(?:^|\/)\.cursor\/hooks\.json$/, run: hooksFile('Cursor') },
  { match: /(?:^|\/)\.cursor\/mcp\.json$/, run: mcpFile('Cursor') },
  { match: /(?:^|\/)\.gemini\/settings\.json$/, run: json(gemini) },
  { match: /(?:^|\/)\.github\/(?:hooks\/[^/]+|copilot\/settings(?:\.local)?)\.json$/, run: hooksFile('GitHub Copilot') },
  { match: /(?:^|\/)\.codex\/hooks\.json$/, run: hooksFile('Codex') },
  { match: /(?:^|\/)\.codex\/config\.toml$/, run: toml(codex) },
  { match: /(?:^|\/)\.(?:roo|amazonq|kiro\/settings)\/mcp\.json$/, run: mcpFile('an AI agent') },
  { match: INSTRUCTIONS, run: instructions },
];
