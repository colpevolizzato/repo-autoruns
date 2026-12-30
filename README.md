# repo-autoruns

[Leggilo in italiano](README.it.md)

Some project folders start running commands as soon as you touch them. You open one in VS Code and a task fires. You start an AI agent in it and a hook runs. You type `npm install` and there goes a postinstall script.

Most of the time that's fine. Sometimes it isn't: there are [fake job interviews](https://about.gitlab.com/blog/how-to-detect-and-prevent-contagious-interview-ide-attacks/) where the "coding test" you're sent installs malware the moment you open it and click "Trust".

So before opening a folder you got from someone else, run this on it. It tells you what would start on its own, and when. It only reads files, it never runs anything from them, and it has no dependencies.

Here's what it prints for a trap folder:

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

A "linting" task that runs a font file is not something you want to find out about later.

## Running it

You need Node.js 20 or newer (and git, if you use `npx` like this):

```sh
# a GitHub repo, without cloning it
npx github:colpevolizzato/repo-autoruns https://github.com/someone/some-repo

# a folder you already have
npx github:colpevolizzato/repo-autoruns ./some-folder
```

Options:

- `--all` also shows the minor stuff (notes)
- `--json` or `--markdown` if you want to feed the output to something else
- `--fail-on suspicious|runs|note|never` decides when it exits with 1. The default is `suspicious`
- `--write-baseline file` saves what's there now as "ok, I've seen it"
- `--baseline file` hides whatever you saved that way

Exit code 0 means nothing at that level, 1 means it found something, 2 means something went wrong.

## Reading the results

`SUSPICIOUS` means it starts by itself and also looks dodgy: it downloads something and runs it, runs a font or an image as a program, hides its code, that kind of thing. Don't open the folder before you've understood why.

`RUNS` means it starts by itself. Usually it's perfectly normal. Read the command and decide.

`note` is for things that need one more step from you, or only happen inside a container or a subfolder.

## In your own project

It's easy to approve a pull request without noticing that it added something that runs automatically. There's a GitHub Action for that:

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

You'll probably already have a few legit ones, so create the baseline once with `--write-baseline .github/autoruns-baseline.json` and commit it. If one of those commands changes later, or a script it loads changes, it shows up again. Keep an eye on changes to the baseline file itself too (a `CODEOWNERS` rule does the job).

## What gets checked

- On opening: VS Code tasks, settings and workspace files, dev containers, JetBrains startup tasks, Vim and Emacs project files
- AI agents: hooks for Claude Code, Codex, Copilot, Cursor and Gemini CLI, MCP servers, settings that redirect your API key somewhere else, invisible text hidden in `CLAUDE.md`, `AGENTS.md` and friends
- In the terminal: direnv, mise
- On install: npm, pnpm, yarn and bun scripts, `.npmrc`, `.pnpmfile`, `binding.gyp`, Composer, `setup.py`, Python build backends, Gemfile
- With git: hooks and config inside `.git` (matters when you get a project as a zip), repos hidden in subfolders, submodule tricks, husky, lefthook, pre-commit
- On build: `build.rs`, `.cargo/config.toml`, Gradle, Maven, MSBuild

When a command calls a script, it opens that script too, and the ones it imports.

## What it can't do

It can't tell you a repo is safe. If the malware is inside the app and only starts when you run `npm start` or the tests yourself, this won't see it. It doesn't look inside dependencies either.

The warning signs are just patterns, and someone careful can get around them. That's why it lists everything that auto-runs, not only the suspicious bits.

I couldn't check the Cursor hooks format or the Gemini CLI settings path against official docs, so if something's off there, please tell me.

If you really don't trust some code, open it in a VM.

## Using it from code

```js
import { fromDirectory, scan } from 'repo-autoruns';

const { findings } = scan(fromDirectory('./some-folder'));
```

## Contributing

If you know another file that makes some tool run things on its own, I'd like to hear about it. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to add it, it's usually a few lines.

## License

Free to use. If you use it commercially, credit me. That's all, details in [LICENSE](LICENSE).
