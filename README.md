# ChordPro Songs

An [Obsidian](https://obsidian.md) plugin for song sheets in the [ChordPro](https://www.chordpro.org) format (`.cho`). Read them on stage, edit chords by dragging them, see the notes of every chord and the key signature, play in another key, and export PDF songbooks. It works on desktop, tablet and phone.

![Reading view with chord tones and German note names](docs/reading-view.png)

## Features

- **`.cho` files are part of the vault**: `.cho`, `.chordpro`, `.chopro` and `.crd` files show up in the file explorer and quick switcher, and open in their own view.
- **Search song text**: find songs by a few words of the lyrics, title or artist. Chords, accents and syllable hyphens don't get in the way (`uber allem` finds "ü[C]ber allem"), and the song opens at the matching line. It searches the songs folder set in the settings (default `songs`) and its subfolders. Obsidian's own search only looks inside Markdown files, so this is a separate search.
- **Three modes**, switched with the buttons in the tab header:
  - **Reading view**: display only. Transpose for playing, chord tones, German note names (H for B, B for B♭, Fis for F♯) and chord numbers (1, 4, 5 for G, C, D in G major) change only what you see, never the file.
  - **Chord editing**: click a letter to add a chord, drag chords to move them, or select one and use the keyboard or the toolbar at the bottom. Double-click a line to change its lyrics. Made for touch screens too.
  - **Source**: the raw ChordPro text, with chords and directives highlighted.
- **English and German**: the plugin uses Obsidian's language (see [Translations](#translations) to add one).
- **Theory help**:
  - Chord tones under every chord, with the bass note of slash chords marked. Handy on instruments where you pick which chord tone to play.
  - Chords as numbers counted from the key (see [Chord numbers](#chord-numbers)).
  - Key signature on a staff. Click it to switch between treble and bass clef.
  - Key detection when the song has no `{key}`.
  - Transposing that spells chords correctly for the target key (F♯ in D major, G♭ in E♭ minor).
- **Uses the whole screen**: long songs flow into several columns. If a song is longer than one screen, swipe to turn pages; tap the left or right side to move one column. There is also a fullscreen mode; there a song that needs less than the screen is centred, at the text size you set.
- **New songs**: paste lyrics, chords-over-lyrics text or ChordPro, and the plugin converts it. German chord names (H, B, fis) are converted if you want.
- **PDF export** of a song, or of a whole folder as a songbook, rendered by ChordPro itself (see [PDF export](#pdf-export)).
- **Songs in Bases**: a song's ChordPro metadata (artist, key, album, a Spotify link, tags …) works as its properties, so a base can list, filter, sort and group your songs (see [Song properties and Bases](#song-properties-and-bases)).

| Columns | Chord editing | Phone |
|---|---|---|
| ![Long song in two columns](docs/columns.png) | ![Chord editing with the selection toolbar](docs/editing.png) | ![Phone](docs/phone.png) |

## Usage

- **Open a song**: click a `.cho` file, or find it by file name with Obsidian's quick switcher (**Ctrl/Cmd+O**), which lists song files like notes.
- **Search song text**: the magnifier button in the ribbon, or the command **Search song text**.
- **New song**: right-click a folder → **New song**, or run the command **New song**.
- **Chord editing**:
  - Click or tap a letter to add a chord there. A cursor shows the place; the arrows in the popover move it by one letter, and so does clicking another letter.
  - Double-click or double-tap a chord to rename it, or a line to change its lyrics. The chords stay with their words, and chords typed in brackets (`[Em]`) are added. **Enter**, **Done** or a click elsewhere keeps the change; **Esc** or **Cancel** drops it.
  - Drag a chord to move it, also into another line. A dashed shadow stays where it was: drop the chord there, or on the bar at the bottom, and nothing changes. **Esc** cancels too. On touch screens, a magnifier above your finger shows the line under it as it will be, with its chords and the shadow.
  - With German names on, chords are shown and typed in German (H, B, fis); the file keeps the English names.
  - With numbers on, the song shows [chord numbers](#chord-numbers). You still type chord names, and the file keeps them.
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

- **Commands** (all can get hotkeys): new song, toggle reading view, toggle source, transpose the reading view up, down or back to the original key, toggle chord tones, toggle German note names, toggle chord numbers, toggle fullscreen, export song as PDF.

## Chord numbers

**Numbers** in the toolbar of the reading view and of chord editing shows chords as numbers instead of names (the Nashville number system). The number is the step of the major scale the chord is built on, counted from the key of the song. A song has the same numbers in every key, so you can play it in any key from the same sheet.

| Key | 1 | 2- | 3- | 4 | 5 | 6- | 7° |
|---|---|---|---|---|---|---|---|
| C major | C | Dm | Em | F | G | Am | Bdim |
| G major | G | Am | Bm | C | D | Em | F♯dim |

- Roots outside the major scale get an accidental: F in G major is ♭7.
- A dash means minor: Em in G major is 6-. Diminished chords have a °, augmented ones a <sup>+</sup>. The rest of the chord is raised: D7 is 5<sup>7</sup>, Em7 is 6-<sup>7</sup>. The bass of a slash chord is a number too: G/B is 1/3.
- Minor keys count from their relative major, as is usual in Nashville charts: in A minor, C is 1, so Am is 6-, F is 4, G is 5 and E7 is 3<sup>7</sup>. The toolbar then shows which note is 1.
- The key is the song's first `{key}`. Without one it is guessed from the chords, and changing chords can change the guess and all numbers with it. **Key** in chord editing sets it.
- Chord tones stay note names, in the key set with **Play in**. In chord editing, you add and rename chords by name. The file, source mode and exported PDFs keep the chord names.

## Song properties and Bases

The metadata a song already has in ChordPro becomes its properties: the standard directives (`{title}`, `{artist}`, `{composer}`, `{album}`, `{year}`, `{key}`, `{tempo}`, `{time}`, `{capo}`, `{copyright}` …) and anything you add with `{meta: name value}`:

```
{title: Morning Field}
{artist: Ann Example}
{album: Early Songs}
{key: E}
{tempo: 68}
{meta: spotify https://open.spotify.com/track/…}
{meta: tags opener, fast}
```

The files stay plain ChordPro. A property given several times becomes a list; `year`, `tempo` and `capo` are numbers; `tags` are tags. The reading view and chord editing show `{meta: …}` lines with the other meta lines, and links for URLs; tags show only in source mode.

Obsidian [Bases](https://help.obsidian.md/bases) can then list, filter, sort and group songs by `note.artist`, `note.key`, `note.spotify` and so on, and clicking a song opens it. [docs/songs.base](docs/songs.base) is a ready-made base: copy it into your vault. Bases tables leave the `note.*` cells of files that aren't Markdown notes empty (filters, sorting and grouping still work), so that base shows the columns as formulas: `formula.artist: note.artist`.

The properties are read-only in Obsidian: edit them in the song. Turn the feature off under **Settings → ChordPro Songs → Song properties**.

## PDF export

Right-click a song → **Export as PDF**, or a folder → **Export songs as PDF songbook**, or run the command **Export song as PDF**. The PDF goes into the folder set in the settings (default `pdf/`) and opens in a new tab.

The PDF is rendered by [ChordPro](https://www.chordpro.org) 6, so it looks exactly like the output of the `chordpro` command. You can use your own ChordPro config file (JSON) by setting its vault path in the settings.

ChordPro runs inside Obsidian, on desktop, tablet and phone alike, on Perl compiled to WebAssembly ([zeroperl](https://github.com/6over3/zeroperl)). The plugin never starts other programs, so you don't need ChordPro installed.

- **Download:** the engine is about 27 MB, too big for Obsidian to install with the plugin. It is attached to each [GitHub release](https://github.com/ttschnz/obsidian-chordpro-plugin/releases), and the first time you export a PDF, the plugin asks before downloading it from the release of its own version into its plugin folder. Updates that keep the same engine download nothing.
- **Check:** each file is checked against its SHA-256 before it is saved, and again each time the engine starts. An engine that doesn't match the plugin version isn't run; the plugin offers to download the matching one.
- **Manage:** **Settings → ChordPro Songs → Built-in engine** shows whether it is installed and lets you download or remove it.
- **Syncing:** if you sync your vault with Obsidian Sync, note that files over 5 MB are not synced on the Standard plan, so download the engine on each device.

### Network use

The plugin only goes online to download the built-in PDF engine: two files from `github.com/ttschnz/obsidian-chordpro-plugin/releases`. That happens only after you confirm it in a dialog or press **Download** in the settings. Nothing about your vault or your songs is sent anywhere, and there is no telemetry.

### Files

The plugin reads and writes only the songs you open or export, the ChordPro config file you set, the PDFs it writes into the PDF folder, and the engine files in its own plugin folder. It doesn't start other programs and doesn't access anything outside the vault. To suggest folders in **New song**, it lists the vault's folder names. **Search song text** reads the song files (`.cho`, `.chordpro`, `.chopro`, `.crd`) in the songs folder set in the settings the first time you search, keeps their text in memory to search it, and rereads a song when it changes. It doesn't list the rest of the vault. For **Song properties**, it reads a song when something asks for its properties, such as a base that lists songs, and rereads it when it changes.

## Installation

Until the plugin is in Obsidian's community plugin list, install it manually or with BRAT:

- **Manual**: download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/ttschnz/obsidian-chordpro-plugin/releases/latest) into `<vault>/.obsidian/plugins/chordpro-songs/`, then enable **ChordPro Songs** under **Settings → Community plugins**.
- **[BRAT](https://github.com/TfTHacker/obsidian42-brat)**: add the beta plugin `ttschnz/obsidian-chordpro-plugin`.

## ChordPro support

The views understand what a song sheet usually contains:
- `{title}`, `{subtitle}`, `{artist}`, `{key}` and other meta directives, also `{meta: name value}`;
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
| `src/meta.ts`, `src/properties.ts` | Song metadata as properties for Bases |
| `src/chordpro.ts` | ChordPro parser and serializer, chord editing operations, text import |
| `src/theory.ts` | Chord tones, keys, key signatures, transposition, chord numbers |
| `src/source-editor.ts` | The CodeMirror source editor |
| `src/modals.ts` | New song and confirm dialogs |
| `src/i18n/` | The plugin's text, one file per language (see [Translations](#translations)) |
| `src/pdf*.ts` | PDF export with the built-in engine |
| `wasm/` | Builds the built-in engine, see [wasm/README.md](wasm/README.md) |

End-to-end tests run the plugin in a real, isolated Obsidian (Linux, needs `obsidian` and `Xvfb`). They never touch your own vaults or Obsidian settings:

```sh
OBSIDIAN_HARNESS_TMP=/tmp/cp-test npm run test:e2e   # also: node test/paging.mjs, test/fullscreen.mjs,
                                                     # test/engine-download.mjs, test/e2e-pdf-wasm.mjs,
                                                     # test/e2e-bases.mjs, test/e2e-language.mjs, test/e2e-editing.mjs
npm run test:pdf                                     # built-in engine vs the chordpro program, PDF by PDF (development only)
```

### Translations

All text of the plugin is in `src/i18n/`: `en.ts` is the reference, with notes on what a text is for. The plugin uses the language Obsidian is set to; a regional variant falls back to its language (`de-CH` to `de`), anything else to English.

To add a language:

1. Copy `src/i18n/de.ts` to `src/i18n/<code>.ts`, with [Obsidian's code](https://github.com/obsidianmd/obsidian-translations#existing-languages) for the language (`fr`, `pt-BR` …), and translate it. Texts with values in them are small functions, so word order and plural forms are up to you.
2. Add it to `LANGUAGES` in `src/i18n/index.ts`.
3. Run `npm run typecheck` and `npm test`. They report missing, unknown and incomplete texts.

A translation can also be partial: type it as `Translation` instead of `Strings`, and the missing texts are shown in English.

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
