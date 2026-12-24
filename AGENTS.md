# ChordPro Songs: notes for coding agents

An Obsidian community plugin, `id: chordpro-songs`, that views, edits and transposes ChordPro (`.cho`) files and exports PDFs. It must work on desktop and mobile (`isDesktopOnly: false`). User documentation is in [README.md](README.md).

## Tooling

- TypeScript (ES modules) in `src/`, bundled by esbuild (`esbuild.config.mjs`) into `dist/main.js`. `tsconfig.json` is `strict`; esbuild only strips types, so `npm run typecheck` is what checks them.
- No `any`: type data from outside (saved settings, worker messages, JSON) as `unknown` and narrow it (`src/settings.ts`, `src/pdf-protocol.ts`, `src/util.ts`). Use only erasable TypeScript syntax (no `enum`, `namespace` or parameter properties), and import `.ts` files with their extension: the unit tests run the sources directly with Node's type stripping.
- Node 22.18 or newer.
- Use npm:

  | Command | What it does |
  |---|---|
  | `npm install` | Install dependencies |
  | `npm run dev -- --vault <test vault>` | Rebuild on change and install into that vault |
  | `npm run build` | Production build |
  | `npm run lint` | ESLint with `eslint-plugin-obsidianmd` |
  | `npm run typecheck` | `tsc --noEmit` |
  | `npm test` | Unit tests |

- `obsidian`, `electron`, `@codemirror/*` and `@lezer/*` are external: Obsidian provides them at runtime.
- Release files: `dist/main.js`, `dist/manifest.json`, `dist/styles.css`. Never commit `dist/` or `main.js`.

## Layout

| Path | Purpose |
|---|---|
| `src/main.ts` | Lifecycle, commands, file menu, settings tab (declarative `getSettingDefinitions()` on Obsidian 1.13+, `display()` on older versions) |
| `src/settings.ts` | Settings type, defaults, and validation of saved data |
| `src/view.ts` | `ChordProView` (a `TextFileView`): reading view, chord editing, source mode, toolbar, columns, paging, fullscreen |
| `src/render.ts` | Renders a parsed song into the DOM |
| `src/meta.ts`, `src/properties.ts` | Song metadata as properties: `meta.ts` turns directives into a frontmatter-like object (unit-tested); `properties.ts` answers `metadataCache.getFileCache()` for songs so Bases sees them, and refuses `processFrontMatter()` on songs. Obsidian has no API for properties of other file types, so this wraps those two methods; `test/e2e-bases.mjs` checks it against the real app |
| `src/chordpro.ts` | Parser and serializer, chord edit operations, plain-text import. **The round trip must be lossless**: `serialize(parse(text)) === text` |
| `src/theory.ts` | Chord tones, keys, key signatures, transposition, chord numbers |
| `src/source-editor.ts` | CodeMirror 6 source editor |
| `src/modals.ts` | New song, confirm dialog |
| `src/search.ts`, `src/text-search.ts` | Search song text: the modal and an index of the songs folder's song files (walked from that folder, never `vault.getFiles()`), kept up to date through vault events (`search.ts`); normalizing and matching without Obsidian, unit-tested (`text-search.ts`) |
| `src/pdf.ts` | PDF export with the built-in engine; asks before downloading it |
| `src/pdf-wasm*.ts`, `src/pdf-worker.ts`, `src/pdf-protocol.ts` | Built-in engine: ChordPro in zeroperl (WebAssembly) in a Web Worker; `pdf-protocol.ts` types and checks the worker messages |
| `src/i18n/` | All UI text: `en.ts` is the reference, `de.ts` the German translation, `index.ts` picks Obsidian's language (`ui.group.text`) |
| `src/util.ts`, `src/env.d.ts` | Small helpers; ambient types (the worker bundle module) |
| `wasm/` | Builds the engine (`nix develop -c npm run build:wasm`); see `wasm/README.md`. `wasm/engine.json` is generated and committed, and CI checks that it builds the same engine |
| `test/` | Unit tests, isolated-Obsidian end-to-end tests (`harness.mjs`), fixtures |

## Rules

- **Mobile:**
  - No Node or Electron APIs at all (the plugin starts no programs; PDF export runs ChordPro in WebAssembly).
  - File access goes through the vault adapter.
- **Network:**
  - The only network access is the engine download in `src/pdf-wasm.ts`. It happens only after the user confirms, and it is disclosed in the README under "Network use".
  - Don't add other network calls or telemetry.
- **Reading view never writes the file.** Display-only state, such as the reading-view transposition, lives in the plugin settings.
- **Cleanup:** register DOM events, timers and observers with `register*`/`registerDomEvent` so unloading is clean. Use `window.setTimeout` and similar (popout windows).
- **UI text:** put it into `src/i18n/en.ts` and every complete translation (`de.ts`), never into the code; use `ui.…` when showing it, not at module load (the language is set in `onload()`). Use sentence case. Keep command IDs stable once released.
- **Test content:** test songs must be public domain or made up (see `test/fixtures/`). Never commit copyrighted lyrics.
- **Third-party code:** when adding or upgrading it, update `THIRD_PARTY_NOTICES.md` and `wasm/licenses/`.

## Testing

```sh
npm test                                            # parser/serializer round trip, theory
OBSIDIAN_HARNESS_TMP=/tmp/cp-test node test/e2e.mjs # real Obsidian (Xvfb), temporary vault only
```

Other end-to-end tests: `test/paging.mjs`, `test/fullscreen.mjs`, `test/engine-download.mjs`, `test/e2e-pdf-wasm.mjs`, `test/e2e-bases.mjs`, `test/e2e-editing.mjs` (chord and lyrics editing with mouse and touch) and `test/e2e-language.mjs` (German UI; `--list` prints all visible text). `npm run test:pdf` compares the built-in engine with native `chordpro`. The harness never touches the user's Obsidian config or vaults: it uses a temporary `--user-data-dir` and HOME. Don't start `obsidian` any other way.

## Releasing

See "Releasing" in README.md:
1. If the engine changed, publish it.
2. Run `npm version <patch|minor|major>`.
3. Push the tag. The workflow drafts the GitHub release.
