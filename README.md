# repo-autoruns

([italiano qui](README.it.md))

Opening a folder can run stuff on your machine. VS Code tasks, AI agent hooks, `npm install` scripts, git hooks... usually harmless, but not always. People are getting hit by [fake job interviews](https://about.gitlab.com/blog/how-to-detect-and-prevent-contagious-interview-ide-attacks/) where the "coding test" installs malware as soon as you open it and click "Trust".

This little tool looks through a folder (or a GitHub repo) and tells you what would start by itself. It only reads, it never runs anything, and there's nothing to install besides Node.

## Try it

Node 20 or newer (plus git for the `npx` way):

```sh
npx github:colpevolizzato/repo-autoruns https://github.com/someone/some-repo
npx github:colpevolizzato/repo-autoruns ./some-folder
```

A GitHub link gets checked without cloning it.

On a booby-trapped folder you get something like this:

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

Yes, that's a "lint" task running a font file. Nope.

## What the labels mean

- `SUSPICIOUS`: starts on its own *and* smells bad (downloads and runs things, runs a font as code, hides what it does...). Figure out why before opening.
- `RUNS`: starts on its own. Most of the time it's fine, just read the command.
- `note`: needs an extra step from you, or only happens in a container or a subfolder. Shown with `--all`.

Other options: `--json`, `--markdown`, `--fail-on <suspicious|runs|note|never>`, `--baseline <file>` and `--write-baseline <file>`. `--help` explains them.

## GitHub Action

So a pull request can't sneak in an auto-run without anyone noticing:

```yaml
on: pull_request
permissions:
  contents: read
jobs:
  autoruns:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: colpevolizzato/repo-autoruns@v0.1.1
        with:
          fail-on: runs
          baseline: .github/autoruns-baseline.json
```

Make the baseline once with `--write-baseline .github/autoruns-baseline.json` and commit it, so the stuff you already know about stays quiet. If a command (or a script it loads) changes, it comes back. Watch out for PRs that edit the baseline itself, a `CODEOWNERS` rule helps.

## What it checks

VS Code tasks and settings, dev containers, JetBrains, Vim/Emacs files. Hooks and MCP servers for Claude Code, Codex, Copilot, Cursor and Gemini CLI, plus hidden text in `CLAUDE.md` / `AGENTS.md`. direnv and mise. npm/pnpm/yarn/bun, Composer, Python and Ruby install stuff. Git hooks and config. Cargo, Gradle, Maven and MSBuild.

It also follows commands into the scripts they call.

## What it doesn't do

It won't tell you a repo is safe. Malware sitting inside the app, waiting for *you* to type `npm start`, goes right past it, and so does anything in the dependencies. The warning signs are just patterns, which is why it lists everything and not only the scary bits.

I couldn't double check the Cursor hooks format or where Gemini CLI keeps its settings. If I got them wrong, tell me.

And if you really don't trust something, use a VM.

## From code

```js
import { fromDirectory, scan } from 'repo-autoruns';

const { findings } = scan(fromDirectory('./some-folder'));
```

## License

[MIT](LICENSE). It's free and open source.

## Thanks

Thank you to everyone who credits me. You don't have to, so it means a lot.

Missing something? See [CONTRIBUTING.md](CONTRIBUTING.md).
