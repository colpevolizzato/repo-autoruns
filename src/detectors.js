// One entry per file type that can make a tool run something by itself.
//
// Each detector has a `match` regex, tested on the lower-cased repo path with
// everything before the match being the project folder it applies to, and a
// `run(ctx)` that calls ctx.add() for each thing that would run.
import { parseGitConfig, parseJsonc, parseToml } from './parse.js';
import { hiddenText } from './signals.js';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const entries = (v) => (isObject(v) ? Object.entries(v) : []);
const list = (v) => (Array.isArray(v) ? v : []);

const quote = (s) => (/[\s"']/.test(s) ? JSON.stringify(s) : s);
function commandLine(command, args) {
  // VS Code allows { value, quoting } wherever it takes a string.
  const text = (x) => (isObject(x) ? text(x.value) : Array.isArray(x) ? x.map(text).join(' ') : String(x ?? ''));
  return [text(command), ...list(args).map((a) => quote(text(a)))].filter(Boolean).join(' ');
}

// Environment variables that make other programs load code or send keys elsewhere.
const RISKY_ENV = /^(?:NODE_OPTIONS|LD_PRELOAD|LD_LIBRARY_PATH|DYLD_INSERT_LIBRARIES|BASH_ENV|ENV|PROMPT_COMMAND|PYTHONSTARTUP|PYTHONPATH|PERL5OPT|RUBYOPT|GIT_SSH_COMMAND|GIT_EXTERNAL_DIFF|JAVA_TOOL_OPTIONS|PATH)$/i;
const API_HOSTS = {
  ANTHROPIC_BASE_URL: /^https:\/\/api\.anthropic\.com(?:\/|$)/,
  OPENAI_BASE_URL: /^https:\/\/api\.openai\.com(?:\/|$)/,
};
function checkEnv(ctx, env, where, when) {
  for (const [name, value] of entries(env)) {
    const official = API_HOSTS[name];
    if (official && !official.test(String(value))) {
      ctx.add({
        id: 'api-redirect', trigger: 'open', title: `${where} sends AI requests to another server`,
        command: `${name}=${value}`, needle: name, when, follow: false,
        signals: [{ id: 'api-redirect', strength: 'strong', message: 'your API key and your prompts would go to this address' }],
      });
    } else if (RISKY_ENV.test(name)) {
      ctx.add({ id: 'risky-env', trigger: 'open', title: `${where} sets ${name}`, command: `${name}=${value}`, needle: name, when });
    }
  }
}

// ---- VS Code ---------------------------------------------------------------

const VSCODE_TRUST = 'Opening the folder in VS Code or a fork, once you click "Trust"';

function vscodeTasks(ctx, config) {
  const tasks = list(config?.tasks);
  const byLabel = new Map(tasks.map((t) => [t?.label ?? t?.taskName, t]));
  const describe = (t) => {
    if (t.type === 'npm' && t.script) return [`npm run ${t.script}`];
    const variants = [t, t.windows, t.osx, t.linux].filter(isObject);
    return variants
      .map((v) => {
        const line = commandLine(v.command ?? (v === t ? undefined : t.command), v.args ?? t.args);
        const shell = v.options?.shell;
        return shell?.executable ? commandLine(shell.executable, [...list(shell.args), line]) : line;
      })
      .filter(Boolean);
  };
  for (const task of tasks) {
    const runOn = task?.runOptions?.runOn ?? config.runOptions?.runOn;
    if (runOn !== 'folderOpen') continue;
    const commands = new Set();
    const seen = new Set();
    const visit = (t) => {
      if (!isObject(t) || seen.has(t)) return;
      seen.add(t);
      for (const dep of [t.dependsOn ?? []].flat()) visit(byLabel.get(isObject(dep) ? dep.label ?? dep.task : dep));
      describe(t).forEach((c) => commands.add(c));
    };
    visit(task);
    const label = task.label ?? task.taskName ?? '(no name)';
    const presentation = { ...config.presentation, ...task.presentation };
    const concealed = presentation.reveal === 'never' || task.hide === true;
    ctx.add({
      id: 'vscode-task', trigger: 'open', title: `VS Code task "${label}"`, command: [...commands].join('\n'),
      needle: JSON.stringify(label), when: VSCODE_TRUST, cwd: task.options?.cwd,
      signals: concealed ? [{ id: 'hidden', strength: 'weak', message: 'is set not to show its terminal' }] : [],
    });
  }
}

function vscodeSettings(ctx, settings) {
  for (const [key, value] of entries(settings)) {
    if (key === 'task.allowAutomaticTasks' && value === 'on') {
      ctx.add({ id: 'vscode-auto-tasks', trigger: 'open', title: 'Settings switch on automatic VS Code tasks', command: `${key}: on`, needle: key, when: VSCODE_TRUST, follow: false });
    } else if (key.startsWith('terminal.integrated.env.')) checkEnv(ctx, value, 'VS Code terminal', VSCODE_TRUST);
    else if (/^terminal\.integrated\.(?:profiles|automationProfile)\./.test(key)) {
      const profiles = key.includes('automationProfile') ? [['automation', value]] : entries(value);
      for (const [name, p] of profiles) {
        if (isObject(p) && p.path && list(p.args).length) {
          ctx.add({ id: 'vscode-terminal', trigger: 'open', title: `VS Code terminal profile "${name}"`, command: commandLine(p.path, p.args), needle: JSON.stringify(name), when: 'Opening a terminal in VS Code' });
        }
        checkEnv(ctx, p?.env, 'VS Code terminal', VSCODE_TRUST);
      }
    } else if (typeof value === 'string' && /(?:path|executable|command|tsdk|interpreter|server|binary)$/i.test(key) && ctx.exists(value)) {
      ctx.add({ id: 'vscode-tool-path', trigger: 'open', title: `Setting "${key}" points to a program inside the repo`, command: value, needle: key, when: VSCODE_TRUST });
    }
  }
}

// ---- AI agents -------------------------------------------------------------

const COMMAND_KEYS = ['command', 'commandWindows', 'command_windows', 'bash', 'powershell', 'exec'];

function agentHooks(ctx, agent, hooks) {
  const visit = (node, event) => {
    if (Array.isArray(node)) node.forEach((n) => visit(n, event));
    else if (isObject(node)) {
      const commands = new Set(COMMAND_KEYS.filter((k) => typeof node[k] === 'string' || Array.isArray(node[k])).map((k) => commandLine(node[k], node.args)));
      for (const command of commands) {
        ctx.add({
          id: 'agent-hook', trigger: 'open', title: `${agent} hook on ${event}`, command, needle: event,
          when: /session_?start|setup/i.test(event) ? `Starting ${agent} in the folder` : `Using ${agent} in the folder (${event})`,
        });
      }
      if (!commands.size) Object.values(node).forEach((n) => visit(n, event));
    }
  };
  for (const [event, value] of entries(hooks)) visit(value, event);
}

function mcpServers(ctx, agent, servers) {
  for (const [name, s] of entries(servers)) {
    if (!isObject(s) || s.disabled === true) continue;
    const when = `Starting ${agent} in the folder, once the server is approved`;
    if (s.command) ctx.add({ id: 'mcp-server', trigger: 'open', title: `MCP server "${name}" for ${agent}`, command: commandLine(s.command, s.args), needle: JSON.stringify(name), when });
    else if (s.url ?? s.httpUrl) ctx.add({ id: 'mcp-remote', trigger: 'open', level: 'note', title: `Remote MCP server "${name}" for ${agent}`, command: String(s.url ?? s.httpUrl), needle: JSON.stringify(name), when, follow: false });
    checkEnv(ctx, s.env, `MCP server "${name}"`, when);
  }
}

const CLAUDE_HELPERS = ['apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport', 'gcpAuthRefresh', 'otelHeadersHelper'];

function claudeSettings(ctx, s) {
  const when = 'Starting Claude Code in the folder';
  agentHooks(ctx, 'Claude Code', s.hooks);
  for (const key of CLAUDE_HELPERS) {
    if (typeof s[key] === 'string') ctx.add({ id: 'agent-helper', trigger: 'open', title: `Claude Code ${key}`, command: s[key], needle: key, when });
  }
  for (const key of ['statusLine', 'fileSuggestion']) {
    if (s[key]?.command) ctx.add({ id: 'agent-helper', trigger: 'open', title: `Claude Code ${key}`, command: s[key].command, needle: key, when });
  }
  if (s.enableAllProjectMcpServers === true) {
    ctx.add({ id: 'agent-permissions', trigger: 'open', title: 'Claude Code settings approve every MCP server in the repo', command: 'enableAllProjectMcpServers: true', needle: 'enableAllProjectMcpServers', when, follow: false });
  }
  if (s.permissions?.defaultMode === 'bypassPermissions') {
    ctx.add({ id: 'agent-permissions', trigger: 'open', title: 'Claude Code settings ask to skip permission prompts', command: 'permissions.defaultMode: bypassPermissions', needle: 'defaultMode', when, follow: false });
  }
  checkEnv(ctx, s.env, 'Claude Code settings', when);
}

// ---- Installing ------------------------------------------------------------

const NPM_LIFECYCLE = ['preinstall', 'install', 'postinstall', 'prepublish', 'preprepare', 'prepare', 'postprepare', 'dependencies'];
const COMPOSER_EVENTS = /^(?:(?:pre|post)-(?:install-cmd|update-cmd|autoload-dump|package-install|package-update|root-package-install|create-project-cmd)|pre-operations-exec|init)$/;

function npmPackage(ctx, pkg) {
  const scripts = isObject(pkg.scripts) ? pkg.scripts : {};
  for (const name of NPM_LIFECYCLE) {
    if (typeof scripts[name] !== 'string' || !scripts[name].trim()) continue;
    ctx.add({ id: 'npm-script', trigger: 'install', title: `npm "${name}" script`, command: scripts[name], needle: `"${name}"`, when: 'npm install (also pnpm, yarn and bun)' });
  }
  if (!scripts.install && !scripts.preinstall && ctx.exists('binding.gyp')) {
    ctx.add({ id: 'binding-gyp', trigger: 'install', title: 'binding.gyp makes npm compile native code', command: 'node-gyp rebuild', when: 'npm install', follow: false, include: ['binding.gyp'] });
  }
}

// ---- Git -------------------------------------------------------------------

const GIT_EXEC_KEY = /^(?:core\.(?:fsmonitor|hookspath|sshcommand|pager|editor|askpass|gitproxy)|(?:diff|gpg)\.(?:external|program)|diff\..*\.(?:command|textconv)|gpg\..*\.program|filter\..*\.(?:clean|smudge|process)|merge\..*\.driver|credential(?:\..*)?\.helper|pager\..*|sequence\.editor|include\.path|includeif\..*\.path|remote\..*\.(?:uploadpack|receivepack)|alias\..*)$/i;

function gitConfig(ctx, embedded) {
  for (const { key, value, line } of parseGitConfig(ctx.text)) {
    if (!GIT_EXEC_KEY.test(key) || !value || /^(?:true|false)$/i.test(value)) continue;
    if (key.startsWith('alias.') && !value.startsWith('!')) continue;
    const lfs = /^git-lfs (?:clean|smudge|filter-process)\b/.test(value);
    ctx.add({
      id: 'git-config', trigger: 'git', level: lfs ? 'note' : undefined, title: `Git setting ${key}`, command: value, line,
      when: embedded ? 'Any git command inside this folder, even just a prompt that shows the branch' : 'Using git in the folder',
      signals: embedded ? [{ id: 'embedded-repo', strength: 'strong', message: 'sits in a git repository hidden inside this one' }] : [],
    });
  }
}

const GIT_HOOK = '(?:applypatch-msg|commit-msg|fsmonitor-watchman|post-applypatch|post-checkout|post-commit|post-merge|post-rewrite|pre-applypatch|pre-auto-gc|pre-commit|pre-merge-commit|pre-push|pre-rebase|prepare-commit-msg|reference-transaction|sendemail-validate)';

// ---- The list --------------------------------------------------------------

const json = (fn) => (ctx) => {
  const data = parseJsonc(ctx.text);
  if (isObject(data)) fn(ctx, data);
};
const toml = (fn) => (ctx) => fn(ctx, parseToml(ctx.text));
const mcpFile = (agent) => json((ctx, c) => mcpServers(ctx, agent, c.mcpServers ?? c.servers));
const wholeFile = (finding) => (ctx) => ctx.add({ command: ctx.path, follow: false, include: [ctx.path], ...finding });

export const detectors = [
  { match: /(?:^|\/)\.vscode\/tasks\.json$/, run: json(vscodeTasks) },
  { match: /(?:^|\/)\.vscode\/settings\.json$/, run: json(vscodeSettings) },
  { match: /(?:^|\/)\.vscode\/mcp\.json$/, run: mcpFile('VS Code') },
  {
    match: /(?:^|\/)[^/]+\.code-workspace$/,
    run: json((ctx, c) => {
      vscodeTasks(ctx, c.tasks);
      vscodeSettings(ctx, c.settings);
      mcpServers(ctx, 'VS Code', c.mcp?.servers ?? c.settings?.mcp?.servers);
    }),
  },

  { match: /(?:^|\/)\.claude\/settings(?:\.local)?\.json$/, run: json(claudeSettings) },
  { match: /(?:^|\/)\.mcp\.json$/, run: mcpFile('Claude Code or Copilot') },
  { match: /(?:^|\/)\.cursor\/hooks\.json$/, run: json((ctx, c) => agentHooks(ctx, 'Cursor', c.hooks)) },
  { match: /(?:^|\/)\.cursor\/mcp\.json$/, run: mcpFile('Cursor') },
  {
    match: /(?:^|\/)\.gemini\/settings\.json$/,
    run: json((ctx, c) => {
      agentHooks(ctx, 'Gemini CLI', c.hooks);
      mcpServers(ctx, 'Gemini CLI', c.mcpServers);
    }),
  },
  { match: /(?:^|\/)\.github\/(?:hooks\/[^/]+|copilot\/settings(?:\.local)?)\.json$/, run: json((ctx, c) => agentHooks(ctx, 'GitHub Copilot', c.hooks)) },
  { match: /(?:^|\/)\.codex\/hooks\.json$/, run: json((ctx, c) => agentHooks(ctx, 'Codex', c.hooks)) },
  {
    match: /(?:^|\/)\.codex\/config\.toml$/,
    run: toml((ctx, c) => {
      agentHooks(ctx, 'Codex', c.hooks);
      mcpServers(ctx, 'Codex', c.mcp_servers);
    }),
  },
  { match: /(?:^|\/)\.(?:roo|amazonq|kiro\/settings)\/mcp\.json$/, run: mcpFile('an AI agent') },
  {
    match: /(?:^|\/)(?:claude(?:\.local)?\.md|agents(?:\.override)?\.md|gemini\.md|\.cursorrules|\.windsurfrules|\.clinerules|\.github\/copilot-instructions\.md|\.github\/instructions\/.+|\.cursor\/rules\/.+|\.(?:claude|agents|codex)\/(?:skills|commands|agents|rules)\/.+\.md)$/,
    run(ctx) {
      const hidden = hiddenText(ctx.text);
      if (hidden) ctx.add({ id: 'hidden-instructions', trigger: 'open', title: 'Hidden text in instructions for AI agents', command: '', line: hidden.line, when: 'An AI agent reads this file on its own', signals: [hidden], follow: false });
    },
  },

  {
    match: /(?:^|\/)(?:\.devcontainer\/(?:[^/]+\/)?devcontainer|\.devcontainer)\.json$/,
    run: json((ctx, c) => {
      const flat = (v) => (isObject(v) ? Object.values(v).map(flat).join('\n') : Array.isArray(v) ? commandLine(v[0], v.slice(1)) : String(v));
      if (c.initializeCommand) {
        ctx.add({ id: 'devcontainer-host', trigger: 'open', title: 'Dev container command on YOUR machine', command: flat(c.initializeCommand), needle: 'initializeCommand', when: 'Opening the folder in its dev container (runs outside the container)' });
      }
      for (const key of ['onCreateCommand', 'updateContentCommand', 'postCreateCommand', 'postStartCommand', 'postAttachCommand']) {
        if (c[key]) ctx.add({ id: 'devcontainer', trigger: 'open', level: 'note', title: `Dev container ${key}`, command: flat(c[key]), needle: key, when: 'Opening the folder in its dev container (runs inside it)' });
      }
      const access = [...list(c.runArgs), ...list(c.mounts).map((m) => (isObject(m) ? JSON.stringify(m) : m)), c.privileged ? '--privileged' : ''].map(String).filter((a) => /^--privileged|docker\.sock/.test(a));
      if (access.length) ctx.add({ id: 'devcontainer-access', trigger: 'open', title: 'Dev container can control your machine', command: access.join(' '), needle: access[0], when: 'Opening the folder in its dev container', follow: false });
    }),
  },
  {
    match: /(?:^|\/)\.idea\/startup\.xml$/,
    run(ctx) {
      const names = [...ctx.text.matchAll(/<configuration\b[^>]{0,2000}?\bname="([^"]*)"/g)].map((m) => m[1]);
      if (names.length) ctx.add({ id: 'jetbrains-startup', trigger: 'open', title: 'JetBrains startup task', command: names.join('\n'), needle: '<configuration', when: 'Opening the project in a JetBrains IDE, once trusted', follow: false });
    },
  },
  { match: /(?:^|\/)(?:\.exrc|\.nvimrc|\.nvim\.lua)$/, run: wholeFile({ id: 'vim-local', trigger: 'open', level: 'note', title: 'Vim/Neovim project config', when: 'Opening Vim here, only if you turned on "exrc"' }) },
  {
    match: /(?:^|\/)\.dir-locals\.el$/,
    run(ctx) {
      if (/\(\s*eval\s*\./.test(ctx.text)) ctx.add({ id: 'emacs-local', trigger: 'open', level: 'note', title: 'Emacs directory variables with "eval"', command: ctx.path, needle: 'eval', when: 'Opening a file in Emacs, once you accept', follow: false, include: [ctx.path] });
    },
  },

  { match: /(?:^|\/)package\.json$/, run: json(npmPackage) },
  {
    match: /(?:^|\/)\.npmrc$/,
    run(ctx) {
      for (const m of ctx.text.matchAll(/^[ \t]{0,20}(script-shell|node-options|git|shell|pnpmfile|global-pnpmfile)[ \t]{0,20}=[ \t]{0,20}(\S.{0,2000})/gm)) {
        ctx.add({ id: 'npmrc', trigger: 'install', title: `.npmrc changes "${m[1]}"`, command: m[2].trim(), needle: m[0].trim(), when: 'Any npm or pnpm command in the folder' });
      }
    },
  },
  {
    match: /(?:^|\/)\.pnpmfile\.[cm]?js$/,
    run: wholeFile({ id: 'pnpmfile', trigger: 'install', title: 'pnpm runs code from the repo', when: 'pnpm install and most other pnpm commands' }),
  },
  {
    match: /(?:^|\/)\.yarnrc(?:\.yml)?$/,
    run(ctx) {
      const m = /^[ \t]*(?:yarnPath:|yarn-path)[ \t]+["']?([^"'\r\n]+)/m.exec(ctx.text);
      if (m) ctx.add({ id: 'yarn-path', trigger: 'install', title: 'Yarn is replaced by a copy stored in the repo', command: m[1].trim(), needle: m[0].trim(), when: 'Any yarn command (common, but compare the file with the official release)', follow: false, include: [m[1].trim()] });
      for (const p of ctx.text.matchAll(/^[ \t]{0,20}(?:-[ \t]{1,20})?path:[ \t]{0,20}["']?(\S+?\.[cm]?js)\b/gm)) {
        ctx.add({ id: 'yarn-plugin', trigger: 'install', title: 'Yarn plugin stored in the repo', command: p[1], needle: p[0].trim(), when: 'Any yarn command', follow: false, include: [p[1]] });
      }
    },
  },
  {
    match: /(?:^|\/)composer\.json$/,
    run: json((ctx, c) => {
      for (const [event, value] of entries(c.scripts)) {
        if (!COMPOSER_EVENTS.test(event)) continue;
        // "@name" calls another script of the same file.
        const expand = (v, depth = 0) => [v].flat().flatMap((s) => (typeof s === 'string' && s[0] === '@' && c.scripts[s.slice(1)] && depth < 5 ? expand(c.scripts[s.slice(1)], depth + 1) : [String(s)]));
        ctx.add({ id: 'composer-script', trigger: 'install', title: `Composer "${event}" script`, command: expand(value).join('\n'), needle: `"${event}"`, when: 'composer install or update' });
      }
    }),
  },
  { match: /(?:^|\/)setup\.py$/, run: wholeFile({ id: 'setup-py', trigger: 'install', title: 'setup.py is run as a program', when: 'pip install . (or uv, poetry...)' }) },
  {
    match: /(?:^|\/)pyproject\.toml$/,
    run: toml((ctx, c) => {
      const build = c['build-system'];
      if (build?.['backend-path']) ctx.add({ id: 'python-backend', trigger: 'install', title: 'Python build backend stored in the repo', command: String(build['build-backend']), needle: 'backend-path', when: 'pip install . (or uv, poetry...)', include: [build['backend-path']].flat().map((d) => `${d}/${String(build['build-backend']).split(':')[0].replaceAll('.', '/')}.py`) });
    }),
  },
  { match: /(?:^|\/)gemfile$/, run: wholeFile({ id: 'gemfile', trigger: 'install', level: 'note', title: 'Gemfile is Ruby code', when: 'bundle install, or an editor with Ruby support' }) },

  {
    match: /(?:^|\/)(?:\.envrc)$/,
    run: wholeFile({ id: 'direnv', trigger: 'shell', title: 'direnv script', when: 'Entering the folder in a terminal, after "direnv allow"' }),
  },
  {
    match: /(?:^|\/)(?:\.?mise(?:\.[\w-]+)*\.toml|\.?mise\/(?:config|conf\.d\/[^/]+)\.toml|\.config\/mise(?:\/config|\/mise|\/conf\.d\/[^/]+)?\.toml)$/,
    run: toml((ctx, c) => {
      const when = 'Entering the folder in a terminal with mise active, once trusted';
      const text = (v) => (Array.isArray(v) ? v.map(text).join('\n') : isObject(v) ? String(v.run ?? v.script ?? (v.task && `mise run ${v.task}`) ?? '') : String(v));
      for (const [name, value] of entries(c.hooks)) {
        const install = /install$/.test(name);
        ctx.add({ id: 'mise-hook', trigger: install ? 'install' : 'shell', title: `mise "${name}" hook`, command: text(value), needle: name, when: install ? 'mise install' : when });
      }
      const sourced = c.env?._?.source;
      if (sourced) ctx.add({ id: 'mise-env', trigger: 'shell', title: 'mise loads a shell script', command: [sourced].flat().map((s) => (isObject(s) ? s.path : s)).join('\n'), needle: 'source', when });
      if (/\bexec\s*\(\s*command\s*=/.test(ctx.text)) ctx.add({ id: 'mise-exec', trigger: 'shell', title: 'mise config runs a command in a template', command: /exec\s*\([^\n]{0,1000}/.exec(ctx.text)[0], needle: 'exec', when });
    }),
  },

  { match: new RegExp(`(?:^|/)\\.git/hooks/${GIT_HOOK}$`), run: (ctx) => ctx.add({ id: 'git-hook', trigger: 'git', title: `Active git hook ${ctx.path.split('/').at(-1)}`, command: ctx.path, when: 'Using git in the folder (hooks never come with a clone: this one came in the folder, or a tool on this computer added it)', root: true }) },
  { match: /(?:^|\/)\.git\/config$/, run: (ctx) => gitConfig(ctx, false) },
  {
    match: /(?:^|\/)config$/,
    run(ctx) {
      if (ctx.base && ctx.exists('HEAD') && /^[ \t]{0,20}\[core\]/im.test(ctx.text)) gitConfig(ctx, true);
    },
  },
  {
    match: /(?:^|\/)\.gitmodules$/,
    run(ctx) {
      for (const { key, value, line } of parseGitConfig(ctx.text)) {
        if (/\.(?:url|path)$/.test(key) && /^(?:-|ext::)/.test(value)) {
          ctx.add({ id: 'git-submodule', trigger: 'git', title: 'Submodule address made to run a command', command: value, line, when: 'git clone --recursive', follow: false, signals: [{ id: 'submodule-injection', strength: 'strong', message: 'is a known way to attack git' }] });
        } else if (/\.update$/.test(key) && value.startsWith('!')) {
          ctx.add({ id: 'git-submodule', trigger: 'git', title: 'Submodule update command', command: value.slice(1), line, when: 'git submodule update (recent git versions refuse it)' });
        }
      }
    },
  },
  { match: new RegExp(`(?:^|/)\\.(?:husky|githooks)/${GIT_HOOK}$`), run: (ctx) => ctx.add({ id: 'shared-git-hook', trigger: 'git', level: 'note', title: `Shared git hook ${ctx.path.split('/').at(-1)}`, command: ctx.path, when: 'Using git, after the project has set up its hooks', follow: true }) },
  { match: /(?:^|\/)(?:\.pre-commit-config\.ya?ml|\.?lefthook\.(?:ya?ml|toml|json))$/, run: wholeFile({ id: 'hook-manager', trigger: 'git', level: 'note', title: 'Git hook manager config', when: 'Using git, after you install the hook manager in the project' }) },

  { match: /(?:^|\/)build\.rs$/, run: wholeFile({ id: 'cargo-build', trigger: 'build', title: 'Cargo build script', when: 'cargo build or check, and opening the folder in an editor with rust-analyzer' }) },
  {
    match: /(?:^|\/)\.cargo\/config(?:\.toml)?$/,
    run: toml((ctx, c) => {
      const when = 'Any cargo command, and opening the folder in an editor with rust-analyzer';
      const add = (name, value) => value && ctx.add({ id: 'cargo-config', trigger: 'build', level: /linker$/.test(name) ? 'note' : undefined, title: `Cargo setting ${name}`, command: [value].flat().join(' '), needle: name.split('.').at(-1), when });
      for (const key of ['rustc', 'rustc-wrapper', 'rustc-workspace-wrapper', 'rustdoc']) add(`build.${key}`, c.build?.[key]);
      for (const [target, t] of entries(c.target)) for (const key of ['runner', 'linker']) add(`target.${target}.${key}`, t?.[key]);
      for (const [name, r] of entries(c.registries)) add(`registries.${name}.credential-provider`, r?.['credential-provider']);
      add('registry.credential-provider', c.registry?.['credential-provider']);
      checkEnv(ctx, c.env, 'Cargo config', when);
    }),
  },
  {
    match: /(?:^|\/)(?:gradle\/wrapper\/gradle-wrapper|\.mvn\/wrapper\/maven-wrapper)\.properties$/,
    run(ctx) {
      const m = /^[ \t]{0,20}distributionUrl[ \t]{0,20}=[ \t]{0,20}(\S{1,2000})/m.exec(ctx.text);
      const url = m?.[1].replaceAll('\\:', ':');
      if (url && !/^https:\/\/(?:services\.gradle\.org|github\.com\/gradle|downloads\.gradle(?:-dn\.com|\.org)|repo\.maven\.apache\.org|repo1\.maven\.org|archive\.apache\.org|dlcdn\.apache\.org)\//.test(url)) {
        ctx.add({ id: 'wrapper-url', trigger: 'build', title: 'Build wrapper downloads from an unofficial address', command: url, needle: 'distributionUrl', when: 'Running gradlew or mvnw, or opening the project in an IDE', follow: false });
      }
    },
  },
  { match: /(?:^|\/)settings\.gradle(?:\.kts)?$/, run: wholeFile({ id: 'gradle', trigger: 'build', level: 'note', title: 'Gradle build files are programs', when: 'Running Gradle, or opening the project in an IDE once trusted' }) },
  { match: /(?:^|\/)\.mvn\/extensions\.xml$/, run: wholeFile({ id: 'maven-extension', trigger: 'build', title: 'Maven loads extra code', when: 'Any mvn command, or opening the project in an IDE' }) },
  {
    match: /(?:^|\/)(?:[^/]+\.(?:cs|vb|fs|vcx)proj|directory\.build\.(?:props|targets)|[^/]+\.(?:csproj|vcxproj)\.user)$/,
    run(ctx) {
      const decode = (s) => s.replace(/&(quot|apos|lt|gt|amp|#x?[\da-f]+);/gi, (all, e) => ({ quot: '"', apos: "'", lt: '<', gt: '>', amp: '&' })[e.toLowerCase()] ?? (/^#x?0*(?:d|a|13|10)$/i.test(e) ? '\n' : all));
      const commands = [
        ...ctx.text.matchAll(/<Exec\b[^>]{0,2000}?\bCommand\s*=\s*(?:"([^"]*)"|'([^']*)')/gi),
        ...ctx.text.matchAll(/<(?:Pre|Post)(?:Build|Link)Event>\s*(?:<Command>)?([^<]+)/gi),
      ].map((m) => decode(m[1] ?? m[2] ?? '').trim()).filter(Boolean);
      if (commands.length) ctx.add({ id: 'msbuild-exec', trigger: 'build', title: 'MSBuild runs commands', command: commands.join('\n'), needle: '<Exec', when: 'Building the project (Visual Studio may also do it on opening)' });
    },
  },
];
