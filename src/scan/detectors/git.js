// Git hooks, git settings, submodules
import { parseGitConfig } from '../../input/parse.js';
import { fileName, wholeFile } from './helpers.js';

const HOOKS = [
  'applypatch-msg', 'commit-msg', 'fsmonitor-watchman', 'post-applypatch', 'post-checkout', 'post-commit', 'post-merge',
  'post-rewrite', 'pre-applypatch', 'pre-auto-gc', 'pre-commit', 'pre-merge-commit', 'pre-push', 'pre-rebase',
  'prepare-commit-msg', 'reference-transaction', 'sendemail-validate',
].join('|');

// git settings that are really "run this program"
const RUNS_A_PROGRAM = new RegExp(
  `^(?:${[
    'core\\.(?:fsmonitor|hookspath|sshcommand|pager|editor|askpass|gitproxy)',
    '(?:diff|gpg)\\.(?:external|program)',
    'diff\\..*\\.(?:command|textconv)',
    'gpg\\..*\\.program',
    'filter\\..*\\.(?:clean|smudge|process)',
    'merge\\..*\\.driver',
    'credential(?:\\..*)?\\.helper',
    'pager\\..*',
    'sequence\\.editor',
    'include\\.path',
    'includeif\\..*\\.path',
    'remote\\..*\\.(?:uploadpack|receivepack)',
    'alias\\..*',
  ].join('|')})$`,
  'i',
);

function settings(ctx, embedded) {
  for (const { key, value, line } of parseGitConfig(ctx.text)) {
    if (!RUNS_A_PROGRAM.test(key) || !value || /^(?:true|false)$/i.test(value)) continue;
    if (key.startsWith('alias.') && !value.startsWith('!')) continue;
    const lfs = /^git-lfs (?:clean|smudge|filter-process)\b/.test(value);
    ctx.add({
      id: 'git-config',
      trigger: 'git',
      level: lfs ? 'note' : undefined,
      title: `Git setting ${key}`,
      command: value,
      line,
      when: embedded ? 'Any git command inside this folder, even just a prompt that shows the branch' : 'Using git in the folder',
      signals: embedded ? [{ id: 'embedded-repo', strength: 'strong', message: 'sits in a git repository hidden inside this one' }] : [],
    });
  }
}

// a folder with HEAD and config is a git repo, whatever it's called
function hiddenRepo(ctx) {
  if (ctx.base && ctx.exists('HEAD') && /^[ \t]{0,20}\[core\]/im.test(ctx.text)) settings(ctx, true);
}

function activeHook(ctx) {
  ctx.add({
    id: 'git-hook',
    trigger: 'git',
    title: `Active git hook ${fileName(ctx.path)}`,
    command: ctx.path,
    when: 'Using git in the folder (hooks never come with a clone: this one came in the folder, or a tool on this computer added it)',
    root: true,
  });
}

function sharedHook(ctx) {
  ctx.add({
    id: 'shared-git-hook',
    trigger: 'git',
    level: 'note',
    title: `Shared git hook ${fileName(ctx.path)}`,
    command: ctx.path,
    when: 'Using git, after the project has set up its hooks',
  });
}

function submodules(ctx) {
  for (const { key, value, line } of parseGitConfig(ctx.text)) {
    if (/\.(?:url|path)$/.test(key) && /^(?:-|ext::)/.test(value)) {
      ctx.add({
        id: 'git-submodule',
        trigger: 'git',
        title: 'Submodule address made to run a command',
        command: value,
        line,
        when: 'git clone --recursive',
        follow: false,
        signals: [{ id: 'submodule-injection', strength: 'strong', message: 'is a known way to attack git' }],
      });
    } else if (/\.update$/.test(key) && value.startsWith('!')) {
      ctx.add({
        id: 'git-submodule',
        trigger: 'git',
        title: 'Submodule update command',
        command: value.slice(1),
        line,
        when: 'git submodule update (recent git versions refuse it)',
      });
    }
  }
}

export const git = [
  { match: new RegExp(`(?:^|/)\\.git/hooks/(?:${HOOKS})$`), run: activeHook },
  { match: /(?:^|\/)\.git\/config$/, run: (ctx) => settings(ctx, false) },
  { match: /(?:^|\/)config$/, run: hiddenRepo },
  { match: /(?:^|\/)\.gitmodules$/, run: submodules },
  { match: new RegExp(`(?:^|/)\\.(?:husky|githooks)/(?:${HOOKS})$`), run: sharedHook },
  {
    match: /(?:^|\/)(?:\.pre-commit-config\.ya?ml|\.?lefthook\.(?:ya?ml|toml|json))$/,
    run: wholeFile({
      id: 'hook-manager',
      trigger: 'git',
      level: 'note',
      title: 'Git hook manager config',
      when: 'Using git, after you install the hook manager in the project',
    }),
  },
];
