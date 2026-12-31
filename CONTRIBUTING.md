# Contributing

Nothing to build or install. Run the tests with:

```sh
npm test
```

## Adding a check

Pick the right file in [src/scan/detectors](src/scan/detectors) and add an entry: a regex for the file path (lowercase) and a `run()` that calls `ctx.add()` for whatever would execute. Copy the entry that looks most like yours.

Add a test in [test/scan.test.js](test/scan.test.js) too. Put the fake files inline as objects, please don't commit real trap files or they'll fire on the next person who opens the repo.

A link to the docs saying the file really runs by itself saves us both some time.

## Where things are

- `src/input`: reading folders, archives, GitHub and config formats
- `src/scan/detectors`: what runs by itself, one file per area
- `src/scan/follow.js`: from a command to the scripts it loads
- `src/scan/signals.js` and `effects.js`: warning signs, and what a script does
- `src/output`: reports and the baseline
- `gui`: the desktop window, in Rust. Try it with `cargo run --manifest-path gui/Cargo.toml`. New files in `src` go in the list in `gui/src/engine.rs` too, a test reminds you

## Keep in mind

- never run, import or eval anything from the scanned repo
- assume someone is trying to break the scanner: cap your regex repetitions, and print through `printable()`
- can't parse a file? report it, don't skip it
- stuff you have to start yourself (like `npm start`) doesn't count

Whatever you send in goes under the same [license](LICENSE) as the rest.

## Bugs and false alarms

Open an issue with the smallest file that shows it. If it's actual malware, don't attach it: describe what it does and report the repo to whoever hosts it.
