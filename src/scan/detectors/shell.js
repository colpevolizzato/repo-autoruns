// Things that start when you cd into the folder: direnv, mise
import { entries, isObject, toml, wholeFile } from './helpers.js';

const ENTERING = 'Entering the folder in a terminal with mise active, once trusted';

function hookCommand(value) {
  if (Array.isArray(value)) return value.map(hookCommand).join('\n');
  if (!isObject(value)) return String(value);
  return String(value.run ?? value.script ?? (value.task && `mise run ${value.task}`) ?? '');
}

function mise(ctx, config) {
  for (const [name, value] of entries(config.hooks)) {
    const installing = /install$/.test(name);
    ctx.add({
      id: 'mise-hook',
      trigger: installing ? 'install' : 'shell',
      title: `mise "${name}" hook`,
      command: hookCommand(value),
      needle: name,
      when: installing ? 'mise install' : ENTERING,
    });
  }

  const sourced = config.env?._?.source;
  if (sourced) {
    ctx.add({
      id: 'mise-env',
      trigger: 'shell',
      title: 'mise loads a shell script',
      command: [sourced].flat().map((s) => (isObject(s) ? s.path : s)).join('\n'),
      needle: 'source',
      when: ENTERING,
    });
  }

  if (/\bexec\s*\(\s*command\s*=/.test(ctx.text)) {
    ctx.add({
      id: 'mise-exec',
      trigger: 'shell',
      title: 'mise config runs a command in a template',
      command: /exec\s*\([^\n]{0,1000}/.exec(ctx.text)[0],
      needle: 'exec',
      when: ENTERING,
    });
  }
}

export const shell = [
  {
    match: /(?:^|\/)\.envrc$/,
    run: wholeFile({
      id: 'direnv',
      trigger: 'shell',
      title: 'direnv script',
      when: 'Entering the folder in a terminal, after "direnv allow"',
    }),
  },
  {
    match: /(?:^|\/)(?:\.?mise(?:\.[\w-]+)*\.toml|\.?mise\/(?:config|conf\.d\/[^/]+)\.toml|\.config\/mise(?:\/config|\/mise|\/conf\.d\/[^/]+)?\.toml)$/,
    run: toml(mise),
  },
];
