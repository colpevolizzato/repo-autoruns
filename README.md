# repo-autoruns

**See what a repository will run by itself, before you open it.**

[Italiano](README.it.md)

Opening a folder is no longer a passive act. Editors run tasks, AI agents run hooks and start MCP servers, package managers run install scripts, git runs hooks. Attackers know it: in the "Contagious Interview" campaign, fake recruiters send developers a take-home test whose `.vscode/tasks.json` [runs malware as soon as the folder is opened and trusted](https://about.gitlab.com/blog/how-to-detect-and-prevent-contagious-interview-ide-attacks/).

`repo-autoruns` lists all of that in one place. It has no dependencies, and it never runs anything from the repository it scans.

```console
$ repo-autoruns take-home-test

take-home-test  (5 files)

1 suspicious, 2 automatic, 0 notes

When you open the folder in an editor or AI agent

  SUSPICIOUS  VS Code task "eslint-check"  .vscode/tasks.json:5
      runs   node public/fonts/fa-solid-400.woff2
      when   Opening the folder in VS Code or a fork, once you click "Trust"
      loads  public/fonts/fa-solid-400.woff2
      !      is set not to show its terminal
      !      runs a file whose type is not code (a font, an image, a text file...)
      !      public/fonts/fa-solid-400.woff2 uses the network

  RUNS  Claude Code hook on SessionStart  .claude/settings.json:3
      runs   node .claude/setup.mjs
      when   Starting Claude Code in the folder
      loads  .claude/setup.mjs

When you install dependencies

  RUNS  npm "prepare" script  package.json:5
      runs   husky
      when   npm install (also pnpm, yarn and bun)
```

## Use it

You need Node.js 20 or later, and git for the `npx github:` form.

```sh
# Without cloning: the archive is read in memory, nothing is written to disk
npx github:colpevolizzato/repo-autoruns https://github.com/someone/some-repo

# A folder you already have, such as an unzipped "coding test"
npx github:colpevolizzato/repo-autoruns ./some-folder
```

| Option | |
|---|---|
| `--all` | also show notes: things that need one more step to run |
| `--json`, `--markdown` | other output formats |
| `--fail-on <level>` | exit with 1 from this level up: `suspicious` (default), `runs`, `note`, `never` |
| `--write-baseline <file>` | accept everything found now |
| `--baseline <file>` | hide what was accepted |

Exit codes: `0` nothing at that level, `1` something found, `2` error.

## Watch your own project

A pull request that adds an auto-run is easy to miss in review. The GitHub Action marks the line and can block the merge:

```yaml
on: pull_request
permissions:
  contents: read
jobs:
  autoruns:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: colpevolizzato/repo-autoruns@v0.1.0
        with:
          fail-on: runs
          baseline: .github/autoruns-baseline.json
```

Create the baseline once with `--write-baseline .github/autoruns-baseline.json` and commit it. An accepted entry counts as new again when its command changes, **or when a script it loads changes**. A pull request can also edit the baseline, so look at changes to that file (a `CODEcolpevolizzatoS` rule helps). The tool never reads a baseline unless you name it.

## What it looks at

| When | What |
|---|---|
| **Opening** | VS Code tasks, settings and `.code-workspace` files; dev containers; JetBrains startup tasks; hooks for Claude Code, Codex, Copilot, Cursor and Gemini CLI; MCP servers; settings that send your AI requests and API key to another server; invisible text in `CLAUDE.md`, `AGENTS.md`, rules and skills; Vim and Emacs project files |
| **Entering in a terminal** | direnv, mise |
| **Installing** | npm, pnpm, yarn and bun scripts, `.npmrc`, `.pnpmfile`, `yarnPath`, `binding.gyp`; Composer; `setup.py` and in-repo Python build backends; Gemfile |
| **Using git** | hooks and settings inside `.git` (they matter when a project arrives as a zip); repositories hidden in a subfolder; submodule tricks; husky, lefthook, pre-commit |
| **Building** | `build.rs`, `.cargo/config.toml`, Gradle, Maven, MSBuild |

It then follows each command into the scripts it loads, through npm scripts and imports, and looks for warning signs there too.

### Levels

- **SUSPICIOUS**: runs by itself *and* shows warning signs. For example it downloads and runs code, runs a font or an image as a program, decodes hidden code, is obfuscated, or uses the network while hiding its window.
- **RUNS**: starts by itself. Usually legitimate: read the command and decide.
- **note**: needs one more step, runs in a container, or belongs to a subfolder.

## What it does not do

- **It does not tell you that a repository is safe.** Malware in the application itself, which runs when *you* type `npm start` or `npm test`, is outside its scope. So is the code of the dependencies.
- The warning signs are pattern matching. A careful attacker can avoid them, which is why every auto-run is listed, suspicious or not.
- Most editors and agents ask you to trust a folder first. The tool describes what happens after you say yes.
- Formats change. The rules for Cursor hooks and the location of the Gemini CLI settings could not be checked against official documentation when this version was written; corrections are welcome.

For code you do not trust, use a virtual machine or a disposable container.

## Use it from code

```js
import { fromDirectory, scan } from 'repo-autoruns';

const { findings } = scan(fromDirectory('./some-folder'));
```

## Contributing

Know another file that makes a tool run something by itself? See [CONTRIBUTING.md](CONTRIBUTING.md): most additions are a few lines in [src/detectors.js](src/detectors.js) and a test.

## License

[MIT](LICENSE)
