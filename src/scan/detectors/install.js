// Package managers: npm and friends, Composer, Python, Ruby
import { entries, isObject, json, toml, wholeFile } from './helpers.js';

const NPM_LIFECYCLE = ['preinstall', 'install', 'postinstall', 'prepublish', 'preprepare', 'prepare', 'postprepare', 'dependencies'];

function npmPackage(ctx, manifest) {
  const scripts = isObject(manifest.scripts) ? manifest.scripts : {};
  for (const name of NPM_LIFECYCLE) {
    if (typeof scripts[name] !== 'string' || !scripts[name].trim()) continue;
    ctx.add({
      id: 'npm-script',
      trigger: 'install',
      title: `npm "${name}" script`,
      command: scripts[name],
      needle: `"${name}"`,
      when: 'npm install (also pnpm, yarn and bun)',
    });
  }
  if (!scripts.install && !scripts.preinstall && ctx.exists('binding.gyp')) {
    ctx.add({
      id: 'binding-gyp',
      trigger: 'install',
      title: 'binding.gyp makes npm compile native code',
      command: 'node-gyp rebuild',
      when: 'npm install',
      follow: false,
      include: ['binding.gyp'],
    });
  }
}

const NPMRC = /^[ \t]{0,20}(script-shell|node-options|git|shell|pnpmfile|global-pnpmfile)[ \t]{0,20}=[ \t]{0,20}(\S.{0,2000})/gm;

function npmrc(ctx) {
  for (const [line, key, value] of ctx.text.matchAll(NPMRC)) {
    ctx.add({
      id: 'npmrc',
      trigger: 'install',
      title: `.npmrc changes "${key}"`,
      command: value.trim(),
      needle: line.trim(),
      when: 'Any npm or pnpm command in the folder',
    });
  }
}

const YARN_PATH = /^[ \t]*(?:yarnPath:|yarn-path)[ \t]+["']?([^"'\r\n]+)/m;
const YARN_PLUGIN = /^[ \t]{0,20}(?:-[ \t]{1,20})?path:[ \t]{0,20}["']?(\S+?\.[cm]?js)\b/gm;

function yarnrc(ctx) {
  const yarnPath = YARN_PATH.exec(ctx.text);
  if (yarnPath) {
    const command = yarnPath[1].trim();
    ctx.add({
      id: 'yarn-path',
      trigger: 'install',
      title: 'Yarn is replaced by a copy stored in the repo',
      command,
      needle: yarnPath[0].trim(),
      when: 'Any yarn command (common, but compare the file with the official release)',
      follow: false,
      include: [command],
    });
  }
  for (const [line, plugin] of ctx.text.matchAll(YARN_PLUGIN)) {
    ctx.add({
      id: 'yarn-plugin',
      trigger: 'install',
      title: 'Yarn plugin stored in the repo',
      command: plugin,
      needle: line.trim(),
      when: 'Any yarn command',
      follow: false,
      include: [plugin],
    });
  }
}

const COMPOSER_STEPS = 'install-cmd|update-cmd|autoload-dump|package-install|package-update|root-package-install|create-project-cmd';
const COMPOSER_EVENTS = new RegExp(`^(?:(?:pre|post)-(?:${COMPOSER_STEPS})|pre-operations-exec|init)$`);

function composer(ctx, manifest) {
  // "@foo" means "run the foo script"
  const expand = (value, depth = 0) =>
    [value].flat().flatMap((step) => {
      const other = typeof step === 'string' && step[0] === '@' && manifest.scripts[step.slice(1)];
      return other && depth < 5 ? expand(other, depth + 1) : [String(step)];
    });
  for (const [event, value] of entries(manifest.scripts)) {
    if (!COMPOSER_EVENTS.test(event)) continue;
    ctx.add({
      id: 'composer-script',
      trigger: 'install',
      title: `Composer "${event}" script`,
      command: expand(value).join('\n'),
      needle: `"${event}"`,
      when: 'composer install or update',
    });
  }
}

const PIP = 'pip install . (or uv, poetry...)';

function pyproject(ctx, config) {
  const build = config['build-system'];
  if (!build?.['backend-path']) return;
  const backend = String(build['build-backend']);
  const file = `${backend.split(':')[0].replaceAll('.', '/')}.py`;
  ctx.add({
    id: 'python-backend',
    trigger: 'install',
    title: 'Python build backend stored in the repo',
    command: backend,
    needle: 'backend-path',
    when: PIP,
    include: [build['backend-path']].flat().map((folder) => `${folder}/${file}`),
  });
}

export const install = [
  { match: /(?:^|\/)package\.json$/, run: json(npmPackage) },
  { match: /(?:^|\/)\.npmrc$/, run: npmrc },
  {
    match: /(?:^|\/)\.pnpmfile\.[cm]?js$/,
    run: wholeFile({
      id: 'pnpmfile',
      trigger: 'install',
      title: 'pnpm runs code from the repo',
      when: 'pnpm install and most other pnpm commands',
    }),
  },
  { match: /(?:^|\/)\.yarnrc(?:\.yml)?$/, run: yarnrc },
  { match: /(?:^|\/)composer\.json$/, run: json(composer) },
  {
    match: /(?:^|\/)setup\.py$/,
    run: wholeFile({ id: 'setup-py', trigger: 'install', title: 'setup.py is run as a program', when: PIP }),
  },
  { match: /(?:^|\/)pyproject\.toml$/, run: toml(pyproject) },
  {
    match: /(?:^|\/)gemfile$/,
    run: wholeFile({
      id: 'gemfile',
      trigger: 'install',
      level: 'note',
      title: 'Gemfile is Ruby code',
      when: 'bundle install, or an editor with Ruby support',
    }),
  },
];
