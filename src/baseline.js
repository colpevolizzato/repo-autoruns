// The "I've already checked these" list. We never pick it up automatically,
// otherwise a malicious repo could just ship one and approve itself.
import fs from 'node:fs';

export function readBaseline(file) {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`Could not read the baseline ${file}: ${e.message}`);
  }
  if (!Array.isArray(data?.accepted)) throw new Error(`${file} is not a repo-autoruns baseline.`);
  return new Set(data.accepted.map((a) => a.fingerprint));
}

export function writeBaseline(file, findings) {
  const accepted = findings.map(({ fingerprint, level, title, file: where, command }) => ({ fingerprint, level, title, file: where, command }));
  fs.writeFileSync(file, `${JSON.stringify({ version: 1, accepted }, null, 2)}\n`);
}

// If a command or a script changes, its fingerprint changes and it comes back.
export function applyBaseline(result, accepted) {
  const findings = result.findings.filter((f) => !accepted.has(f.fingerprint));
  const known = result.findings.length - findings.length;
  const notes = known ? [...result.notes, `${known} already accepted in the baseline.`] : result.notes;
  return { ...result, findings, notes };
}
