// From what the user typed to a finished scan.
import { fromDirectory } from './input/folder.js';
import { browseGitHub, fromGitHub, parseGitHub } from './input/github.js';
import { SourceError } from './input/source.js';
import { scan } from './scan/scan.js';

const MAX_PASSES = 10;

/** Scan a folder or a GitHub address. */
export async function scanTarget(target) {
  const github = parseGitHub(target);
  if (github) return scanGitHub(github);
  if (/^(?:\w{2,}:\/\/|git@|github:)/.test(target)) {
    throw new SourceError('Only GitHub addresses can be scanned directly. For others, clone the repo and scan the folder.');
  }
  return scan(fromDirectory(target));
}

export async function scanGitHub(address, fetchFn = fetch) {
  try {
    const source = await browseGitHub(address, fetchFn);
    // each pass can discover scripts that call other scripts
    for (let pass = 0; pass < MAX_PASSES; pass++) {
      const result = scan(source);
      if (!source.wanted.size) return result;
      await source.fetchWanted();
    }
  } catch {
    // whatever went wrong, the archive is the reliable way (and it reports errors properly)
  }
  return scan(await fromGitHub(address, fetchFn));
}
