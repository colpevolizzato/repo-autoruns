# Contributing

Thanks for having a look. There's nothing to install or build, just run the tests:

```sh
npm test
```

## Adding a new check

Everything lives in [src/detectors.js](src/detectors.js). Each entry has a `match` regex for the file path (in lower case) and a `run` function that calls `ctx.add()` once for every thing that would run.

Then add a test in [test/scan.test.js](test/scan.test.js). Write the fake files as objects inside the test. Please don't commit real trap files, otherwise they'd go off for anyone who opens this repo.

In the pull request, link the official docs showing that the file really does run on its own. It saves a lot of back and forth.

## A few things to keep in mind

- Never run, import or eval anything from the repo being scanned.
- Assume the files were written by someone trying to break the tool. Put a limit on every repetition in a regex, and send anything you print through `printable()`.
- If a file can't be parsed, say so. Don't skip it quietly.
- Things you have to start yourself, like `npm start`, don't count.

## Found a false positive, or something it misses?

Open an issue with the smallest file that shows it. If you've run into real malware, please don't attach it: describe how it works and report the repo to whoever is hosting it.

By sending a contribution you agree to release it under the same [license](LICENSE).
