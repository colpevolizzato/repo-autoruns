// VS Code, dev containers, JetBrains, Vim, Emacs
import { checkEnv, commandLine, entries, isObject, json, list, mcpFile, mcpServers, wholeFile } from './helpers.js';

const TRUST = 'Opening the folder in VS Code or a fork, once you click "Trust"';

// ---- VS Code

// a task can have a different command for each system: report them all
function taskCommands(task) {
  if (task.type === 'npm' && task.script) return [`npm run ${task.script}`];
  return [task, task.windows, task.osx, task.linux]
    .filter(isObject)
    .map((variant) => {
      const command = variant.command ?? (variant === task ? undefined : task.command);
      const line = commandLine(command, variant.args ?? task.args);
      const shell = variant.options?.shell;
      return shell?.executable ? commandLine(shell.executable, [...list(shell.args), line]) : line;
    })
    .filter(Boolean);
}

function tasks(ctx, config) {
  const all = list(config?.tasks);
  const byLabel = new Map(all.map((task) => [task?.label ?? task?.taskName, task]));

  for (const task of all) {
    const runOn = task?.runOptions?.runOn ?? config.runOptions?.runOn;
    if (runOn !== 'folderOpen') continue;

    const commands = new Set();
    const seen = new Set();
    const visit = (t) => {
      if (!isObject(t) || seen.has(t)) return;
      seen.add(t);
      for (const other of [t.dependsOn ?? []].flat()) {
        visit(byLabel.get(isObject(other) ? (other.label ?? other.task) : other));
      }
      taskCommands(t).forEach((c) => commands.add(c));
    };
    visit(task);

    const label = task.label ?? task.taskName ?? '(no name)';
    const reveal = task.presentation?.reveal ?? config.presentation?.reveal;
    const concealed = reveal === 'never' || task.hide === true;
    ctx.add({
      id: 'vscode-task',
      trigger: 'open',
      title: `VS Code task "${label}"`,
      command: [...commands].join('\n'),
      needle: JSON.stringify(label),
      when: TRUST,
      cwd: task.options?.cwd,
      signals: concealed ? [{ id: 'hidden', strength: 'weak', message: 'is set not to show its terminal' }] : [],
    });
  }
}

function terminalProfiles(ctx, key, value) {
  const profiles = key.includes('automationProfile') ? [['automation', value]] : entries(value);
  for (const [name, profile] of profiles) {
    if (isObject(profile) && profile.path && list(profile.args).length) {
      ctx.add({
        id: 'vscode-terminal',
        trigger: 'open',
        title: `VS Code terminal profile "${name}"`,
        command: commandLine(profile.path, profile.args),
        needle: JSON.stringify(name),
        when: 'Opening a terminal in VS Code',
      });
    }
    checkEnv(ctx, profile?.env, 'VS Code terminal', TRUST);
  }
}

const NAMES_A_PROGRAM = /(?:path|executable|command|tsdk|interpreter|server|binary)$/i;

function settings(ctx, config) {
  for (const [key, value] of entries(config)) {
    if (key === 'task.allowAutomaticTasks' && value === 'on') {
      ctx.add({
        id: 'vscode-auto-tasks',
        trigger: 'open',
        title: 'Settings switch on automatic VS Code tasks',
        command: `${key}: on`,
        needle: key,
        when: TRUST,
        follow: false,
      });
    } else if (key.startsWith('terminal.integrated.env.')) {
      checkEnv(ctx, value, 'VS Code terminal', TRUST);
    } else if (/^terminal\.integrated\.(?:profiles|automationProfile)\./.test(key)) {
      terminalProfiles(ctx, key, value);
    } else if (typeof value === 'string' && NAMES_A_PROGRAM.test(key) && ctx.exists(value)) {
      ctx.add({
        id: 'vscode-tool-path',
        trigger: 'open',
        title: `Setting "${key}" points to a program inside the repo`,
        command: value,
        needle: key,
        when: TRUST,
      });
    }
  }
}

function workspace(ctx, config) {
  tasks(ctx, config.tasks);
  settings(ctx, config.settings);
  mcpServers(ctx, 'VS Code', config.mcp?.servers ?? config.settings?.mcp?.servers);
}

// ---- dev containers

const INSIDE_CONTAINER = ['onCreateCommand', 'updateContentCommand', 'postCreateCommand', 'postStartCommand', 'postAttachCommand'];

// a string, a list of arguments, or an object with several of those
function lifecycleCommand(value) {
  if (isObject(value)) return Object.values(value).map(lifecycleCommand).join('\n');
  return Array.isArray(value) ? commandLine(value[0], value.slice(1)) : String(value);
}

function devcontainer(ctx, config) {
  if (config.initializeCommand) {
    ctx.add({
      id: 'devcontainer-host',
      trigger: 'open',
      title: 'Dev container command on YOUR machine',
      command: lifecycleCommand(config.initializeCommand),
      needle: 'initializeCommand',
      when: 'Opening the folder in its dev container (runs outside the container)',
    });
  }
  for (const key of INSIDE_CONTAINER) {
    if (!config[key]) continue;
    ctx.add({
      id: 'devcontainer',
      trigger: 'open',
      level: 'note',
      title: `Dev container ${key}`,
      command: lifecycleCommand(config[key]),
      needle: key,
      when: 'Opening the folder in its dev container (runs inside it)',
    });
  }

  const mounts = list(config.mounts).map((m) => (isObject(m) ? JSON.stringify(m) : m));
  const access = [...list(config.runArgs), ...mounts, config.privileged ? '--privileged' : '']
    .map(String)
    .filter((option) => /^--privileged|docker\.sock/.test(option));
  if (access.length) {
    ctx.add({
      id: 'devcontainer-access',
      trigger: 'open',
      title: 'Dev container can control your machine',
      command: access.join(' '),
      needle: access[0],
      when: 'Opening the folder in its dev container',
      follow: false,
    });
  }
}

// ---- the others

function jetbrains(ctx) {
  const names = [...ctx.text.matchAll(/<configuration\b[^>]{0,2000}?\bname="([^"]*)"/g)].map((m) => m[1]);
  if (!names.length) return;
  ctx.add({
    id: 'jetbrains-startup',
    trigger: 'open',
    title: 'JetBrains startup task',
    command: names.join('\n'),
    needle: '<configuration',
    when: 'Opening the project in a JetBrains IDE, once trusted',
    follow: false,
  });
}

function emacs(ctx) {
  if (!/\(\s*eval\s*\./.test(ctx.text)) return;
  ctx.add({
    id: 'emacs-local',
    trigger: 'open',
    level: 'note',
    title: 'Emacs directory variables with "eval"',
    command: ctx.path,
    needle: 'eval',
    when: 'Opening a file in Emacs, once you accept',
    follow: false,
    include: [ctx.path],
  });
}

export const editors = [
  { match: /(?:^|\/)\.vscode\/tasks\.json$/, run: json(tasks) },
  { match: /(?:^|\/)\.vscode\/settings\.json$/, run: json(settings) },
  { match: /(?:^|\/)\.vscode\/mcp\.json$/, run: mcpFile('VS Code') },
  { match: /(?:^|\/)[^/]+\.code-workspace$/, run: json(workspace) },
  { match: /(?:^|\/)(?:\.devcontainer\/(?:[^/]+\/)?devcontainer|\.devcontainer)\.json$/, run: json(devcontainer) },
  { match: /(?:^|\/)\.idea\/startup\.xml$/, run: jetbrains },
  {
    match: /(?:^|\/)(?:\.exrc|\.nvimrc|\.nvim\.lua)$/,
    run: wholeFile({
      id: 'vim-local',
      trigger: 'open',
      level: 'note',
      title: 'Vim/Neovim project config',
      when: 'Opening Vim here, only if you turned on "exrc"',
    }),
  },
  { match: /(?:^|\/)\.dir-locals\.el$/, run: emacs },
];
