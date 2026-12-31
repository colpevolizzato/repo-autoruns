// Every file we know of that can make something run by itself.
//
// Regex on the path (lowercase) + what to do with it. Whatever is in front of
// the match is the project folder: sub/.vscode/tasks.json belongs to sub/
import { agents } from './agents.js';
import { build } from './build.js';
import { editors } from './editors.js';
import { git } from './git.js';
import { install } from './install.js';
import { shell } from './shell.js';

export const detectors = [...editors, ...agents, ...install, ...shell, ...git, ...build];

// one quick test per path, so the 99% of files that match nothing cost nothing
const ANY = new RegExp(detectors.map((d) => `(?:${d.match.source})`).join('|'));
export const mayRun = (lowerCasePath) => ANY.test(lowerCasePath);
