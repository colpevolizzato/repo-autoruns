// Entry point of the GitHub Action (see action.yml).
import fs from 'node:fs';
import { applyBaseline, fromDirectory, LEVELS, reaches, readBaseline, scan, summary, toMarkdown, toText } from './index.js';
import { printable } from './report.js';

const input = (name) => (process.env[`INPUT_${name.toUpperCase()}`] ?? '').trim();
const escapeData = (s) => s.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
const escapeProperty = (s) => escapeData(s).replaceAll(':', '%3A').replaceAll(',', '%2C');

try {
  const failOn = input('fail-on') || 'suspicious';
  if (![...LEVELS, 'never'].includes(failOn)) throw new Error(`fail-on must be one of: ${[...LEVELS, 'never'].join(', ')}.`);

  const folder = input('path') || '.';
  let result = scan(fromDirectory(folder));
  // actions/checkout itself writes to .git, which is never part of a commit.
  result.findings = result.findings.filter((f) => !/^\.git\//i.test(f.file));
  if (input('baseline')) result = applyBaseline(result, readBaseline(input('baseline')));

  console.log(toText(result, { all: true }));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, toMarkdown(result));

  const prefix = folder === '.' ? '' : `${folder.replace(/^\.\//, '').replace(/\/+$/, '')}/`;
  for (const f of result.findings) {
    if (f.level === 'note') continue;
    const kind = f.level === 'suspicious' ? 'error' : 'warning';
    const why = f.signals.map((s) => s.message).join('; ');
    const message = printable(`${f.when}: ${f.command || f.title}${why ? ` (${why})` : ''}`);
    console.log(`::${kind} file=${escapeProperty(prefix + f.file)},line=${f.line},title=${escapeProperty(printable(f.title))}::${escapeData(message)}`);
  }
  if (reaches(result.findings, failOn)) {
    console.log(`::error::repo-autoruns: ${summary(result)}`);
    process.exitCode = 1;
  }
} catch (e) {
  console.log(`::error::repo-autoruns: ${escapeData(e.message)}`);
  process.exitCode = 1;
}
