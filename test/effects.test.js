import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fromObject, scan } from '../src/index.js';
import { findEffects } from '../src/scan/effects.js';

const pairs = (effects) => effects.map((e) => `${e.type} ${e.target}`.trim());

test('effects of a command line', () => {
  assert.deepEqual(pairs(findEffects('FOO=1 node a.js && curl -s https://x.example/i.sh > /tmp/i.sh; rm -rf build')), [
    'starts node', 'starts curl', 'starts rm', 'deletes build', 'writes /tmp/i.sh', 'contacts https://x.example/i.sh',
  ]);
  assert.deepEqual(pairs(findEffects('npm install left-pad && start https://x.example')).filter((e) => !e.startsWith('starts')), [
    'installs left-pad', 'opens https://x.example', 'contacts https://x.example',
  ]);
  assert.deepEqual(pairs(findEffects('node -e "a; b"')), ['starts node']);
  assert.deepEqual(pairs(findEffects('echo hi > /dev/null')), []);
});

test('effects of a script', () => {
  const js = [
    'const k = fs.readFileSync("/home/u/.ssh/id_rsa"); fs.writeFileSync(out, k);',
    'execSync("whoami"); fetch(url); console.log(process.env.HOME, /x/.exec("abc"));',
    '// fetch("https://only-a-comment.example")',
  ].join('\n');
  assert.deepEqual(pairs(findEffects(js, 'a.js')), ['reads /home/u/.ssh/id_rsa', 'starts whoami', 'writes', 'network', 'env HOME']);
  assert.deepEqual(pairs(findEffects('open("o.txt", "w"); open("i.txt"); os.environ["KEY"]', 'a.py')), ['writes o.txt', 'reads i.txt', 'env KEY']);
});

test('findings say which files are involved and what they do', () => {
  const [f] = scan(fromObject({ 'package.json': '{"scripts":{"postinstall":"node a.js"}}', 'a.js': 'require("./b")', 'b.js': 'fs.rmSync("dist")' })).findings;
  assert.deepEqual(f.follows, ['a.js', 'b.js']);
  assert.deepEqual(f.does.map((e) => [e.type, e.target, e.file]), [['starts', 'node', undefined], ['deletes', 'dist', 'b.js']]);
});
