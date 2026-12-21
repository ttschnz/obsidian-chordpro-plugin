# ChordPro Songs

An [Obsidian](https://obsidian.md) plugin for song sheets in the [ChordPro](https://www.chordpro.org) format (`.cho`). Read them on stage, edit chords by dragging them, see the notes of every chord and the key signature, play in another key, and export PDF songbooks. It works on desktop, tablet and phone.

![Reading view with chord tones and German note names](docs/reading-view.png)

## Features

- **`.cho` files are part of the vault**: `.cho`, `.chordpro`, `.chopro` and `.crd` files show up in the file explorer, search and quick switcher, and open in their own view.
- **Three modes**, switched with the buttons in the tab header:
  - **Reading view**: display only. Transpose for playing, chord tones and German note names change only what you see, never the file.
  - **Chord editing**: click a letter to add a chord, drag chords to move them, or select one and use the keyboard or the toolbar at the bottom.
  - **Source**: the raw ChordPro text, with chords and directives highlighted.
- **Theory help**:
  - Chord tones under every chord, with the bass note of slash chords marked. Handy on instruments where you pick which chord tone to play.
  - Key signature on a staff. Click it to switch between treble and bass clef.
  - Key detection when the song has no `{key}`.
  - Transposing that spells chords correctly for the target key (F♯ in D major, G♭ in E♭ minor).
- **Uses the whole screen**: long songs flow into several columns. If a song is longer than one screen, swipe to turn pages; tap the left or right side to move one column. There is also a fullscreen mode.
- **New songs**: paste lyrics, chords-over-lyrics text or ChordPro, and the plugin converts it. German chord names (H, B, fis) are converted if you want.
- **PDF export** of a song, or of a whole folder as a songbook, rendered by ChordPro itself (see [PDF export](#pdf-export)).

| Columns | Chord editing | Phone |
|---|---|---|
| ![Long song in two columns](docs/columns.png) | ![Chord editing with the selection toolbar](docs/editing.png) | ![Phone](docs/phone.png) |

## Usage

- **Open a song**: click a `.cho` file, or use the **Find song** ribbon button or command, which searches titles and file names.
- **New song**: right-click a folder → **New song**, or run the command **New song**.
- **Chord editing**:
  - Click a letter to add a chord there. Double-click a chord to rename it.
  - Drag a chord to move it, also into another line.
  - The selected chord can be moved with the keyboard:

    | Keys | Action |
    |---|---|
    | ← → | One letter |
    | Shift+← → | One word |
    | ↑ ↓ | Line above / below |
    | Delete | Remove |
    | Enter or F2 | Rename |
    | Tab | Next chord |
    | Ctrl+Z / Ctrl+Y | Undo / redo |

  - On touch screens, the toolbar at the bottom has the same actions.
  - **Key** writes `{key}` into the file. **Transpose** rewrites all chords in the file.
- **Reading view**:
  - **Play in** shows the song in another key without changing the file. The plugin remembers this per song; reset it under **Settings → ChordPro Songs**.
  - Turning pages:

    | Input | Action |
    |---|---|
    | PageUp / PageDown / Space | Page |
    | ← → | One column |
    | Swipe | Page |
    | Tap the left third / elsewhere | One column back / forward |

- **Commands** (all can get hotkeys): new song, find song, toggle reading view, toggle source, transpose the reading view up, down or back to the original key, toggle chord tones, toggle German note names, toggle fullscreen, export song as PDF.

## PDF export

Right-click a song → **Export as PDF**, or a folder → **Export songs as PDF songbook**, or run the command **Export song as PDF**. The PDF goes into the folder set in the settings (default `pdf/`) and opens in a new tab.

The PDF is rendered by [ChordPro](https://www.chordpro.org), so it looks exactly like the output of the `chordpro` command. You can use your own ChordPro config file (JSON) by setting its vault path in the settings. There are two engines:

- **Installed `chordpro`** (desktop only): if the `chordpro` program is installed, the plugin runs it. Nothing is downloaded.
- **Built-in engine** (desktop, tablet and phone): ChordPro running inside Obsidian on Perl compiled to WebAssembly ([zeroperl](https://github.com/6over3/zeroperl)).
  - **Download:** it is about 27 MB, too big for Obsidian to install with the plugin. It is attached to each [GitHub release](https://github.com/ttschnz/obsidian-chordpro-plugin/releases), and the first time you export with it, the plugin asks before downloading it from the release of its own version into its plugin folder. Updates that keep the same engine download nothing.
  - **Check:** each file is checked against its SHA-256 before it is saved, and again each time the engine starts. An engine that doesn't match the plugin version isn't run; the plugin offers to download the matching one.
  - **Manage:** **Settings → ChordPro Songs → Built-in engine** shows whether it is installed and lets you download or remove it.
  - **Syncing:** if you sync your vault with Obsidian Sync, note that files over 5 MB are not synced on the Standard plan, so download the engine on each device.

The **Engine** setting picks one: **Automatic** uses the installed `chordpro` on desktop if there is one, and the built-in engine otherwise.

### Network use

The plugin only goes online to download the built-in PDF engine: two files from `github.com/ttschnz/obsidian-chordpro-plugin/releases`. That happens only after you confirm it in a dialog or press **Download** in the settings. Nothing about your vault or your songs is sent anywhere, and there is no telemetry.

### Programs and files outside the vault

On desktop, when the **Engine** setting picks the installed `chordpro` (the default **Automatic** does if one is found), the plugin runs that program: the one on your `PATH`, or the path set in **ChordPro command**. It passes the song files, the config file from your vault and the output path inside the PDF folder, so the plugin itself reads and writes only files in the vault. ChordPro may also read its own config files from your home folder (for example `~/.config/chordpro/`), as it does when you run it yourself. The built-in engine and everything else in the plugin work only with files inside the vault and the plugin's own folder.

For **Find song**, which lists your songs by title, the plugin lists the vault's files, keeps only the song files (`.cho`, `.chordpro`, `.chopro`, `.crd`) and reads their titles; other notes are not read.

## Installation

Until the plugin is in Obsidian's community plugin list, install it manually or with BRAT:

- **Manual**: download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/ttschnz/obsidian-chordpro-plugin/releases/latest) into `<vault>/.obsidian/plugins/chordpro-songs/`, then enable **ChordPro Songs** under **Settings → Community plugins**.
- **[BRAT](https://github.com/TfTHacker/obsidian42-brat)**: add the beta plugin `ttschnz/obsidian-chordpro-plugin`.

## ChordPro support

The views understand what a song sheet usually contains:
- `{title}`, `{subtitle}`, `{artist}`, `{key}` and other meta directives;
- verse, chorus and bridge sections, with labels;
- `{start_of_part: …}` and other environments;
- `{chorus}` references, comments, and chord-only lines.

Anything else is kept exactly as written and shown as-is. Saving never changes lines you didn't edit. The PDF export uses the complete ChordPro implementation, including grids, tabs, `{define}` and config files.

## Development

```sh
npm install
npm run dev -- --vault /path/to/test-vault    # rebuild on change, install into that vault
npm run build                                 # production build into dist/
npm run lint
npm run typecheck                             # tsc --noEmit
npm test                                      # unit tests (parser, serializer, music theory)
```

The plugin is written in strict TypeScript and bundled with esbuild. Development needs Node 22.18 or newer (the unit tests run the TypeScript sources directly):

| File | What it does |
|---|---|
| `src/main.ts` | Plugin lifecycle, commands, settings tab |
| `src/settings.ts` | Settings, defaults, checking saved settings |
| `src/view.ts` | The song view (reading view, chord editing, source mode, columns, paging, fullscreen) |
| `src/render.ts` | Renders a parsed song |
| `src/chordpro.ts` | ChordPro parser and serializer, chord editing operations, text import |
| `src/theory.ts` | Chord tones, keys, key signatures, transposition |
| `src/source-editor.ts` | The CodeMirror source editor |
| `src/modals.ts` | New song, find song, confirm dialogs |
| `src/pdf*.ts` | PDF export (native `chordpro` and the built-in engine) |
| `wasm/` | Builds the built-in engine, see [wasm/README.md](wasm/README.md) |

End-to-end tests run the plugin in a real, isolated Obsidian (Linux, needs `obsidian` and `Xvfb`). They never touch your own vaults or Obsidian settings:

```sh
OBSIDIAN_HARNESS_TMP=/tmp/cp-test npm run test:e2e   # also: node test/paging.mjs, test/fullscreen.mjs,
                                                     # test/engine-download.mjs, test/e2e-pdf-wasm.mjs
npm run test:pdf                                     # built-in engine vs native chordpro, PDF by PDF
```

### Releasing

1. If the engine changed (a new ChordPro via `nix flake update`, a new zeroperl, or a change in `wasm/`), run `nix develop -c npm run build:wasm` and commit `wasm/engine.json` (and `flake.lock`). The "PDF engine is reproducible" workflow checks on every push that CI builds the same engine.
2. Add a `## <version>` section to `CHANGELOG.md`; it becomes the release notes.
3. Run `npm version patch` (or `minor`/`major`). This updates `package.json`, `manifest.json` and `versions.json` and creates the tag.
4. Push with `git push --follow-tags`. The release workflow builds and tests the plugin, builds the PDF engine from the pinned sources and checks it against `wasm/engine.json`, attests all files, and drafts the release with `main.js`, `manifest.json`, `styles.css`, `zeroperl.wasm` and `chordpro-lib.tar`. Publish the draft on GitHub.

## License

The plugin is released under the [MIT License](LICENSE).

The built-in PDF engine is not part of the plugin files; it is downloaded separately. It contains third-party software under its own licenses, notably:
- [ChordPro](https://github.com/ChordPro/chordpro) by Johan Vromans, under the [Artistic License 2.0](wasm/licenses/Artistic-2.0.txt);
- Perl, PDF::API2 and other Perl modules;
- zeroperl.

`main.js` includes zeroperl-ts (Apache-2.0). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the full list. This plugin is not affiliated with the ChordPro project.
