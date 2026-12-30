#!/usr/bin/env node
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { applyBaseline, fromDirectory, fromGitHub, LEVELS, parseGitHub, reaches, readBaseline, scan, toJson, toMarkdown, toText, writeBaseline } from './index.js';

const HELP = `
See what a repository will run by itself before you open it.

Usage
  repo-autoruns [folder]                        scan a folder (default: this one)
  repo-autoruns https://github.com/owner/repo   scan without cloning
  repo-autoruns github:owner/repo#branch

Options
  --all                 also show notes (things that need an extra step to run)
  --json                print JSON
  --markdown            print Markdown
  --fail-on <level>     exit with 1 from this level up: suspicious (default),
                        runs, note or never
  --baseline <file>     ignore what this file lists as already accepted
  --write-baseline <file>  accept everything found now, and save it there
  --no-color            plain text (NO_COLOR works too)
  -v, --version
  -h, --help

Exit codes: 0 nothing at the --fail-on level, 1 something found, 2 error.
Nothing from the scanned repository is ever run.
`;

async function main() {
  const { values: opt, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      all: { type: 'boolean' },
      json: { type: 'boolean' },
      markdown: { type: 'boolean' },
      'fail-on': { type: 'string', default: 'suspicious' },
      baseline: { type: 'string' },
      'write-baseline': { type: 'string' },
      'no-color': { type: 'boolean' },
      version: { type: 'boolean', short: 'v' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (opt.help) return void console.log(HELP);
  if (opt.version) return void console.log(JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
  if (positionals.length > 1) throw new Error('Give one folder or address at a time.');
  if (![...LEVELS, 'never'].includes(opt['fail-on'])) throw new Error(`--fail-on must be one of: ${[...LEVELS, 'never'].join(', ')}.`);

  const target = positionals[0] ?? '.';
  const github = parseGitHub(target);
  if (!github && /^(?:\w+:\/\/|git@|github:)/.test(target)) throw new Error('Only GitHub addresses can be scanned directly. For others, clone the repo and scan the folder.');

  if (github && process.stderr.isTTY) console.error('Downloading (nothing is written to disk)...');
  let result = scan(github ? await fromGitHub(github) : fromDirectory(target));
  if (opt['write-baseline']) {
    writeBaseline(opt['write-baseline'], result.findings);
    console.log(`Accepted ${result.findings.length} finding(s) in ${opt['write-baseline']}.`);
    return;
  }
  if (opt.baseline) result = applyBaseline(result, readBaseline(opt.baseline));

  const color = !opt['no-color'] && !process.env.NO_COLOR && process.stdout.isTTY;
  console.log(opt.json ? toJson(result) : opt.markdown ? toMarkdown(result) : toText(result, { color, all: opt.all }));
  if (reaches(result.findings, opt['fail-on'])) process.exitCode = 1;
}

main().catch((e) => {
  console.error(`repo-autoruns: ${e.message}`);
  process.exitCode = 2;
});
