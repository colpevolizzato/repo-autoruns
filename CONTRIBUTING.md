# Contributing

The project has no dependencies and no build step. Run the tests with:

```sh
npm test
```

## Adding a detector

1. Add an entry to the list in [src/detectors.js](src/detectors.js): a `match` regex for the path (lower case) and a `run` function that calls `ctx.add()` for each thing that would run.
2. Add a test in [test/scan.test.js](test/scan.test.js). Write the files as objects in the test: do **not** commit real trap files, they would fire on whoever opens this repo.
3. In the pull request, link the official documentation that says the file is run automatically.

## Rules

- Never run, import or evaluate anything from the scanned repository.
- The input is hostile. Bound every repetition in a regex, and pass everything you print through `printable()`.
- A file that cannot be understood must be reported, not skipped.
- Something that needs a deliberate command, such as `npm start`, is not an auto-run.

## False positives and missed cases

Open an issue with the smallest file that shows the problem. If you found live malware, do not attach it: describe the mechanism, and report the repository to the platform that hosts it.
