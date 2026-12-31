// Path regex (lowercase) -> what to do with it. Whatever comes before the match
// is the project folder, so sub/.vscode/tasks.json belongs to sub/
import { agents } from './agents.js';
import { build } from './build.js';
import { editors } from './editors.js';
import { git } from './git.js';
import { install } from './install.js';
import { shell } from './shell.js';

export const detectors = [...editors, ...agents, ...install, ...shell, ...git, ...build];

// cheap check first, almost no file matches anything
const ANY = new RegExp(detectors.map((d) => `(?:${d.match.source})`).join('|'));
export const mayRun = (lowerCasePath) => ANY.test(lowerCasePath);
