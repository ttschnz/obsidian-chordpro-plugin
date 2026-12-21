# WebAssembly PDF engine (ChordPro in zeroperl)

PDF export on mobile (and optionally on desktop) runs the real ChordPro 6 Perl code inside
[zeroperl](https://github.com/6over3/zeroperl): Perl 5.42 compiled to WASI, from npm
`@6over3/zeroperl-ts`. The PDFs are the same as the ones from native `chordpro`
(`test/pdf-wasm.mjs` compares them object by object, by raster image and by extracted text).

## Files

| File | What it is |
|---|---|
| `build-assets.mjs` | Builds the two engine files into `dist/` and writes `engine.json` |
| `engine.json` | Versions, sizes and SHA-256 of the engine files. Committed; the plugin embeds it to check the engine, and the release workflow checks that its own build matches it |
| `worker-build.mjs` | Bundles `src/pdf-worker.js` (engine + zeroperl-ts, with a small loader patch) into a worker script string. `esbuild.config.mjs` embeds it into `main.js` |
| `shim/` | Pure-Perl stand-ins for XS modules zeroperl lacks: `Object/Pad.pm` (a source filter for the subset of Object::Pad that ChordPro, Text::Layout and SVGPDF use), `POSIX.pm`, `Storable.pm` (`dclone`) and `mro.pm` |
| `licenses/` | License texts of everything in the engine; copied into `chordpro-lib.tar` |
| `trace/features.cho` | A song that uses many directives. The build uses it to find which modules are needed |

Runtime code:
- `src/pdf.js` chooses the engine and asks before downloading;
- `src/pdf-wasm.js` downloads, checks and loads the engine files and runs the worker;
- `src/pdf-worker.js` is the worker;
- `src/pdf-wasm-engine.js` holds the Perl VFS and the render driver.

## How the plugin gets the engine

Obsidian installs only `main.js`, `manifest.json` and `styles.css` from a plugin release, and the engine is about 27 MB. The release workflow builds the two engine files and attaches them to the same release, and the plugin downloads them once, after the user confirms, from the release of its own version: `https://github.com/ttschnz/obsidian-chordpro-plugin/releases/download/<plugin version>/<file>`.

`engine.json` is bundled into `main.js`, so every plugin version knows the sizes and SHA-256 hashes of the engine it was released with:
- downloads are checked before they are written into the plugin folder;
- files with the wrong size count as not installed (this check reads nothing, so the settings tab uses it too);
- each time the engine starts, the installed files are hashed (they are read anyway to start it). If they don't match, the engine doesn't run; the export explains why and offers to download the matching files, which overwrite the old ones. The old files are not deleted first, because the plugin folder may be synced to other devices.

A plugin update that keeps the same engine downloads nothing.

The release workflow builds the engine from pinned sources: `flake.lock` pins nixpkgs and with it ChordPro and all its Perl modules, and `package-lock.json` pins zeroperl. The build is reproducible, so CI produces exactly the files in `engine.json`; the release fails if it doesn't. The "PDF engine is reproducible" workflow runs the same check on every push that touches the engine's inputs. The release notes list the hashes, and the files have build provenance attestations (`gh attestation verify <file> --repo ttschnz/obsidian-chordpro-plugin`).

## Rebuild

Prerequisites:
- Node ≥ 18;
- `npm install`, which pins `@6over3/zeroperl-ts`;
- nix with flakes, for the pinned `chordpro` (`nix develop`). Any `chordpro` on `PATH` whose Perl modules are pure Perl apart from the XS modules the shims replace also works, but only the pinned one gives the files in `engine.json`. The script finds the module trees from the `chordpro` wrapper script.

```sh
nix develop -c npm run build:wasm   # -> dist/zeroperl.wasm, dist/chordpro-lib.tar, wasm/engine.json   (~10 s)
npm run test:pdf                # wasm vs native comparison (add -- --all for a 60-song songbook)
OBSIDIAN_HARNESS_TMP=/some/tmp node test/e2e-pdf-wasm.mjs      # inside isolated Obsidian, desktop + mobile emulation
OBSIDIAN_HARNESS_TMP=/some/tmp node test/engine-download.mjs   # download, checksum, install, remove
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
