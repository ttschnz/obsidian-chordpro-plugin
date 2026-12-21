# WebAssembly PDF engine (ChordPro in zeroperl)

PDF export on mobile (and optionally on desktop) runs the real ChordPro 6 Perl code inside
[zeroperl](https://github.com/6over3/zeroperl): Perl 5.42 compiled to WASI, from npm
`@6over3/zeroperl-ts`. The PDFs are the same as the ones from native `chordpro`
(`test/pdf-wasm.mjs` compares them object by object, by raster image and by extracted text).

## Files

| File | What it is |
|---|---|
| `build-assets.mjs` | Builds the two engine files into `dist/` and writes `engine.json` |
| `engine.json` | Release tag, sizes and SHA-256 of the engine files. Committed; the plugin embeds it to download and check the engine |
| `publish-engine.mjs` | Uploads the engine files as the GitHub release named in `engine.json` (needs `gh`) |
| `worker-build.mjs` | Bundles `src/pdf-worker.ts` (engine + zeroperl-ts, with a small loader patch) into a worker script string. `esbuild.config.mjs` embeds it into `main.js` |
| `shim/` | Pure-Perl stand-ins for XS modules zeroperl lacks: `Object/Pad.pm` (a source filter for the subset of Object::Pad that ChordPro, Text::Layout and SVGPDF use), `POSIX.pm`, `Storable.pm` (`dclone`) and `mro.pm` |
| `licenses/` | License texts of everything in the engine; copied into `chordpro-lib.tar` |
| `trace/features.cho` | A song that uses many directives. The build uses it to find which modules are needed |

Runtime code:
- `src/pdf.ts` chooses the engine and asks before downloading;
- `src/pdf-wasm.ts` downloads, checks and loads the engine files and runs the worker;
- `src/pdf-worker.ts` is the worker;
- `src/pdf-wasm-engine.ts` holds the Perl VFS and the render driver.

## How the plugin gets the engine

Obsidian installs only `main.js`, `manifest.json` and `styles.css` from a plugin release, and the engine is about 27 MB. So the plugin downloads the two engine files once, after the user confirms. It gets them from the release `engine.json` names, `https://github.com/ttschnz/obsidian-chordpro-plugin/releases/download/<tag>/<file>`. Both files are checked against the sizes and SHA-256 hashes in `engine.json` before they are written into the plugin folder. An engine whose sizes don't match `engine.json`, such as one left over from an older plugin version, counts as not installed and is downloaded again.

## Rebuild

Prerequisites:
- Node ≥ 18;
- `npm install`, which pins `@6over3/zeroperl-ts`;
- a working `chordpro` on `PATH` whose Perl modules are pure Perl apart from the XS modules the shims replace. The script finds the module trees from the `chordpro` wrapper script, for example a nix-installed one.

```sh
npm run build:wasm              # -> dist/zeroperl.wasm, dist/chordpro-lib.tar, wasm/engine.json   (~10 s)
npm run test:pdf                # wasm vs native comparison (add -- --all for a 60-song songbook)
OBSIDIAN_HARNESS_TMP=/some/tmp node test/e2e-pdf-wasm.mjs      # inside isolated Obsidian, desktop + mobile emulation
OBSIDIAN_HARNESS_TMP=/some/tmp node test/engine-download.mjs   # download, checksum, install, remove
npm run publish:engine          # once per new engine.json, before the plugin release that uses it
```

During development, `npm run dev -- --vault <vault>` copies the engine files from `dist/` into the vault's plugin folder too, so nothing has to be downloaded.

Options for `build-assets.mjs`:

- `--chordpro <script>`: a different chordpro wrapper.
- `--songs <dir>`: songs used for tracing (default `test/fixtures/songs`).
- `--config <json>`: config used for tracing (default `test/fixtures/a5-german.json`).
- `--out <dir>`: output folder (default `dist`).
- `--verbose`: print ChordPro's output while tracing.

### How the module set is chosen

All pure-Perl trees of the chordpro install are mounted into zeroperl's in-memory file system.
That excludes Wx, Alien-wxWidgets, and the XS modules Object-Pad, XS-Parse-Keyword and
XS-Parse-Sublike. The shims go first in `@INC`. ChordPro then runs three times inside zeroperl:

1. the fixture songs as one songbook, with the fixture config (A5, German note names);
2. `trace/features.cho` with the same config;
3. `trace/features.cho` with ChordPro's default config, which has chord diagrams on.

Every file whose contents the interpreter reads goes into `chordpro-lib.tar` (about 145 modules).
The build also adds all of `ChordPro/res/config` and `ChordPro/res/fonts`, so that a user config
can still `include` the built-in presets. Perl's core library comes from inside the zeroperl
wasm. A feature that needs a module no trace run loaded fails at runtime with
`Can't locate X.pm in @INC`. To fix that, add a song that uses the feature to `trace/` and
rebuild.

## Upgrading

- **ChordPro**: update the installed chordpro, rebuild the assets, then run `npm run test:pdf -- --all`. Update the versions in `THIRD_PARTY_NOTICES.md`.
  Newer ChordPro releases use more Object::Pad syntax (`:mutator`, `:accessor`, `BUILD`). If
  loading fails with a syntax error in a class file, extend `shim/Object/Pad.pm`.
- **zeroperl-ts**: `worker-build.mjs` patches three exact snippets of
  `dist/esm/index.js`. The patch forces the `fetch` loader path inside workers and drops the
  `node:fs` branch. If a snippet no longer matches, the build stops with a clear error.
