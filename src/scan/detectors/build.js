// Build tools, which IDEs often start on their own: Cargo, Gradle, Maven, MSBuild
import { checkEnv, entries, toml, wholeFile } from './helpers.js';

function cargo(ctx, config) {
  const when = 'Any cargo command, and opening the folder in an editor with rust-analyzer';
  const add = (name, value) => {
    if (!value) return;
    ctx.add({
      id: 'cargo-config',
      trigger: 'build',
      level: name.endsWith('linker') ? 'note' : undefined,
      title: `Cargo setting ${name}`,
      command: [value].flat().join(' '),
      needle: name.split('.').at(-1),
      when,
    });
  };

  for (const key of ['rustc', 'rustc-wrapper', 'rustc-workspace-wrapper', 'rustdoc']) add(`build.${key}`, config.build?.[key]);
  for (const [name, target] of entries(config.target)) {
    add(`target.${name}.runner`, target?.runner);
    add(`target.${name}.linker`, target?.linker);
  }
  for (const [name, registry] of entries(config.registries)) {
    add(`registries.${name}.credential-provider`, registry?.['credential-provider']);
  }
  add('registry.credential-provider', config.registry?.['credential-provider']);
  checkEnv(ctx, config.env, 'Cargo config', when);
}

const OFFICIAL_DOWNLOADS = new RegExp(
  `^https://(?:${[
    'services\\.gradle\\.org',
    'github\\.com/gradle',
    'downloads\\.gradle(?:-dn\\.com|\\.org)',
    'repo\\.maven\\.apache\\.org',
    'repo1\\.maven\\.org',
    'archive\\.apache\\.org',
    'dlcdn\\.apache\\.org',
  ].join('|')})/`,
);

function wrapper(ctx) {
  const setting = /^[ \t]{0,20}distributionUrl[ \t]{0,20}=[ \t]{0,20}(\S{1,2000})/m.exec(ctx.text);
  const url = setting?.[1].replaceAll('\\:', ':');
  if (!url || OFFICIAL_DOWNLOADS.test(url)) return;
  ctx.add({
    id: 'wrapper-url',
    trigger: 'build',
    title: 'Build wrapper downloads from an unofficial address',
    command: url,
    needle: 'distributionUrl',
    when: 'Running gradlew or mvnw, or opening the project in an IDE',
    follow: false,
  });
}

const XML = { quot: '"', apos: "'", lt: '<', gt: '>', amp: '&' };

function decodeXml(text) {
  return text.replace(/&(quot|apos|lt|gt|amp|#x?[\da-f]+);/gi, (all, entity) => {
    const newline = /^#x?0*(?:d|a|13|10)$/i.test(entity);
    return XML[entity.toLowerCase()] ?? (newline ? '\n' : all);
  });
}

function msbuild(ctx) {
  const commands = [
    ...ctx.text.matchAll(/<Exec\b[^>]{0,2000}?\bCommand\s*=\s*(?:"([^"]*)"|'([^']*)')/gi),
    ...ctx.text.matchAll(/<(?:Pre|Post)(?:Build|Link)Event>\s*(?:<Command>)?([^<]+)/gi),
  ]
    .map((m) => decodeXml(m[1] ?? m[2] ?? '').trim())
    .filter(Boolean);
  if (!commands.length) return;
  ctx.add({
    id: 'msbuild-exec',
    trigger: 'build',
    title: 'MSBuild runs commands',
    command: commands.join('\n'),
    needle: '<Exec',
    when: 'Building the project (Visual Studio may also do it on opening)',
  });
}

export const build = [
  {
    match: /(?:^|\/)build\.rs$/,
    run: wholeFile({
      id: 'cargo-build',
      trigger: 'build',
      title: 'Cargo build script',
      when: 'cargo build or check, and opening the folder in an editor with rust-analyzer',
    }),
  },
  { match: /(?:^|\/)\.cargo\/config(?:\.toml)?$/, run: toml(cargo) },
  { match: /(?:^|\/)(?:gradle\/wrapper\/gradle-wrapper|\.mvn\/wrapper\/maven-wrapper)\.properties$/, run: wrapper },
  {
    match: /(?:^|\/)settings\.gradle(?:\.kts)?$/,
    run: wholeFile({
      id: 'gradle',
      trigger: 'build',
      level: 'note',
      title: 'Gradle build files are programs',
      when: 'Running Gradle, or opening the project in an IDE once trusted',
    }),
  },
  {
    match: /(?:^|\/)\.mvn\/extensions\.xml$/,
    run: wholeFile({
      id: 'maven-extension',
      trigger: 'build',
      title: 'Maven loads extra code',
      when: 'Any mvn command, or opening the project in an IDE',
    }),
  },
  {
    match: /(?:^|\/)(?:[^/]+\.(?:cs|vb|fs|vcx)proj|directory\.build\.(?:props|targets)|[^/]+\.(?:csproj|vcxproj)\.user)$/,
    run: msbuild,
  },
];
