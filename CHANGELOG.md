# Changelog

The release workflow uses the section of the released version as the GitHub release notes.

## 0.1.5

- Passes Obsidian's plugin review, which 0.1.4 didn't because of how one style was set. Works the same as
  0.1.4; see there for what is new since 0.1.3.

## 0.1.4

- **Chord numbers**: the reading view and chord editing can show chords as Nashville numbers, counted from
  the song's key: G, C, D7 and Em in G major are 1, 4, 5⁷ and 6-. Minor keys count from their relative major.
  Switch it with "Numbers" in the toolbar, in the settings or with the command "Toggle chord numbers". You
  still type chord names, and files keep them.
- **German user interface**: the plugin follows Obsidian's language. Languages without a translation show
  English; adding one takes a single file (see "Translations" in the README).
- **German chord names**: "German note names" now covers the chords themselves, in the reading view and in
  chord editing (B → H, Bb → B, F#m → Fism, as ChordPro's German output). Before, only chord tones and keys
  changed. Files keep the English names; while the option is on, the chord popover also shows and reads
  German names.
- Chord editing, especially on touch screens:
  - A **cursor** shows where a chord is added: under the mouse, and after a click or tap. In the popover,
    arrows move it by one letter; clicking another letter moves it and keeps what you typed.
  - **Double-click or double-tap a line to change its lyrics**; the chords stay with their words.
    Double-tapping a chord renames it, as double-clicking did.
  - Dragging a chord leaves a dashed **shadow** in its place. Dropping the chord there, or on the new bar
    at the bottom, changes nothing, and Esc cancels the drag. On touch screens, a magnifier shows the line
    under your finger as it will be, with its other chords and the shadow. A chord moves exactly as far as
    the pointer, wherever you grabbed it.
  - Phones: Obsidian's navigation bar no longer covers the chord toolbar, dragging a chord down no longer
    opens the command palette, and the popover has a button to close it.
  - Tablets: the columns stay as they are while the on-screen keyboard is open.
  - Setting the key of a song without one keeps the selected chord selected. Before, the selection jumped
    to the line above.
- Fullscreen: a song that needs less than the screen keeps the text size set with the zoom buttons and is
  centred. It is no longer scaled up to fill the screen, which made the text of short songs far too large.
- Tags (`{meta: tags …}`) no longer show in the reading view and in chord editing, only in source mode.
  They still work as properties.
- Annotations (`[*text]`) show without the asterisk, and typing or importing them with German chord names
  on no longer changes them (`*Intro/Bridge` became `*Intro/Bbridge`).
- The key F♯ major (`{key: F#}`, or F♯ picked as the key to play in or transpose to) is no longer read as
  F major. The same goes for C♯ major, and for keys written with the characters ♯ and ♭.
- Transposing keeps the closing bracket of chords such as `C2(no3)`, and moves chords given in brackets
  along: `A(A)` becomes `B(B)`, `F(gsus)` becomes `G(asus)`. They no longer count towards the chord tones.
- Chord popover: confirming a chord unchanged with "German names" ticked no longer turns B into Bb;
  Bb and f# typed with it ticked are understood.
- Closing a song right after editing it saves it at once, not only up to two seconds later.

## 0.1.3

- Reset text size: the reading view's text size shows between the zoom buttons (toolbar and fullscreen
  bar) as a percentage; click it to go back to 100%. Also the command "Reading view: reset text size".
- Fullscreen: a song that needs less than the screen is scaled up (at most 3×) and centred instead of
  sitting in the top left corner. Only transforms: no line wraps differently or moves to another column;
  columns slide together to close the room after their text. Reading view only.
- **Search song text** (ribbon button and command): finds songs by words of their lyrics, title or artist,
  ignoring chords, accents and syllable hyphens, and opens the song at the matching line.
  It searches the songs folder (the setting, formerly "Folder for new songs") and its subfolders.
  Obsidian's search only looks inside Markdown files.
- Comments before the first section (such as `{comment: Schweizerdeutsch: …}`) now read like the
  artist and copyright lines; comments inside the song keep their highlight.
- **Song properties for Bases**: a song's ChordPro metadata (`{artist}`, `{key}`, `{album}` …, and any
  `{meta: name value}`, such as a Spotify link) works as its properties, so Obsidian Bases can list,
  filter, sort and group songs. The files stay plain ChordPro. Example base: `docs/songs.base`.
- The reading view shows `{meta: …}` lines, with links for URLs.

## 0.1.2

- PDF export always uses the built-in engine; the plugin no longer runs an installed `chordpro` program
  (no shell execution). The **Engine** and **ChordPro command** settings are gone.
- **Find song** (ribbon button and command) is gone, so the plugin no longer lists the vault's files:
  Obsidian's quick switcher already finds song files by name.
- Song rendering uses Obsidian's `createEl` helpers.
- Columns are laid out by the plugin instead of CSS multi-column (only partly supported by older
  Obsidian versions). A chorus that continues in the next column keeps its border only beside its own lines.

## 0.1.1

- The PDF engine is built by the release workflow from pinned sources (`flake.lock`, `package-lock.json`)
  and attached to each plugin release; the plugin downloads it from the release of its own version.
- The installed engine is checked against its SHA-256 hashes each time it starts. An engine that doesn't
  match the plugin version isn't run; the export offers to download the matching one.
- Styles: no `!important` and no `text-decoration` (review lint); the dotted link and the
  unknown-chord marker are drawn with borders instead.
- Settings: on Obsidian 1.13 and newer the settings tab is declared with `getSettingDefinitions()`, so
  its settings show up in the settings search. Older versions get the same tab as before.
- Development: the sources are strict TypeScript (`npm run typecheck`); development needs Node 22.18 or newer.

## 0.1.0

First release.

- `.cho`, `.chordpro`, `.chopro` and `.crd` files open in their own view and show up in the file explorer.
- Three modes: **reading** (display only: play in another key, chord tones, German note names, never changes the file), **editing** (click to add, drag to move, rename, delete, transpose, undo/redo) and **source** (the ChordPro text).
- Chord tones with the bass note marked, and the key signature of the song's key.
- Multi-column layout that fills the screen, with swipe, tap and wheel paging that snaps to columns.
- Fullscreen.
- PDF export of a song or a whole folder as a songbook, with the installed `chordpro` program on desktop or a built-in WebAssembly engine on every device (downloaded on first use after asking, checked against SHA-256 hashes).
- Works on desktop, tablet and phone.
