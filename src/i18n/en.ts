// The plugin's text in English: the reference for the other languages (see index.ts).
// Text with values in it is a function; everything else is a plain string.

export const en = {
  commands: {
    newSong: "New song",
    searchText: "Search song text",
    toggleReading: "Toggle reading view / editing",
    toggleSource: "Toggle source / chord editing",
    viewUp: "Reading view: show a semitone higher",
    viewDown: "Reading view: show a semitone lower",
    viewOriginal: "Reading view: show original key",
    resetTextSize: "Reading view: reset text size",
    toggleTones: "Toggle chord tones",
    toggleFullscreen: "Toggle fullscreen",
    toggleGerman: "Toggle German note names",
    toggleNumbers: "Toggle chord numbers",
    exportPdf: "Export song as PDF (ChordPro)",
  },

  /** context menu of files and folders */
  menu: {
    newSong: "New song",
    exportPdf: "Export as PDF",
    exportSongbook: "Export songs as PDF songbook",
  },

  settings: {
    defaultMode: "Open songs in",
    modeView: "Reading view",
    modeEdit: "Chord editing",
    modeSource: "Source",
    songsFolder: "Songs folder",
    songsFolderDesc: "Search song text looks in this folder and its subfolders. New songs go here when no song is open. Empty: the whole vault.",
    columns: "Columns",
    columnsDesc: "Use the full width: long songs flow into several columns instead of scrolling down.",
    tones: "Chord tones",
    tonesDesc: "Show the notes of every chord.",
    german: "German note names",
    germanDesc: "Chords, tones and keys as H, B, Fis and fis-Moll. You also type chords that way; files keep the English names.",
    numbers: "Chord numbers",
    numbersDesc: "Show chords as Nashville numbers, counted from the song's key: in G major, G, C, D and Em are 1, 4, 5 and 6-. Minor keys count from the relative major. You still type chord names; files keep them.",
    viewFontSize: "Reading view text size",
    editFontSize: "Editing text size",
    transpositions: "Reading view transpositions",
    transpositionsCount: (songs: number) => (songs === 1 ? "1 song is shown in a different key than written." : `${songs} songs are shown in a different key than written.`),
    transpositionsNone: "No song is shown transposed.",
    transpositionsReset: "Reset all",
    properties: "Song properties",
    propertiesDesc: "Use the songs' ChordPro metadata ({artist: …}, {key: …}, {meta: spotify …}) as properties, so bases can list, filter and sort songs by them.",
    pdfHeading: "PDF export",
    engine: "Built-in engine",
    engineChecking: "Checking…",
    engineMissing: (chordpro: string, mb: number) => `ChordPro ${chordpro} for PDF export on any device. Not installed: ${mb} MB, downloaded from the plugin's GitHub releases.`,
    engineInstalled: (chordpro: string, mb: number) => `ChordPro ${chordpro} is installed (${mb} MB in the plugin folder).`,
    engineDownload: "Download",
    engineRemove: "Remove",
    configPath: "ChordPro config",
    configPathDesc: "Vault path of a ChordPro config file (JSON). Empty: ChordPro's defaults.",
    pdfFolder: "PDF folder",
    pdfFolderDesc: "Vault folder for exported PDFs.",
    openPdf: "Open PDF after export",
  },

  /** the song view: tab, header buttons, toolbar */
  view: {
    untitled: "Song",
    readingView: "Reading view",
    editChords: "Edit chords",
    source: "Source",
    chordEditing: "Chord editing",
    noChords: "No chords",
    writtenIn: (key: string) => `(written in ${key})`,
    keyGuessed: "(Guessed)",
    key: "Key",
    saveGuessedKey: "Guessed, save",
    saveGuessedKeyTip: "Write {key: …} into the file",
    playIn: "Play in",
    transpose: "Transpose",
    lowerView: "Show a semitone lower (file unchanged)",
    higherView: "Show a semitone higher (file unchanged)",
    lowerFile: "Transpose the song a semitone down",
    higherFile: "Transpose the song a semitone up",
    originalKey: (key: string) => `${key} (original)`,
    original: "Original",
    transposedTo: (key: string) => `Transposed to ${key}`,
    tones: "Chord tones",
    tonesTip: "Show the notes of every chord",
    columns: "Columns",
    columnsTip: "Use the full width: several columns instead of scrolling down",
    german: "German names",
    germanTip: "H, B, Fis, fis-Moll for chords, tones and keys (files keep the English names)",
    numbers: "Numbers",
    numbersTip: "Chords as Nashville numbers: in G major, G, C, D and Em are 1, 4, 5 and 6- (files keep the chord names)",
    /** in minor keys with chord numbers: the note that is 1 */
    numberOne: (tonic: string) => `(1 = ${tonic})`,
    previousPage: "Previous page (PageUp)",
    nextPage: "Next page (PageDown / Space)",
    smallerText: "Smaller text",
    largerText: "Larger text",
    resetTextSize: "Reset text size",
    undo: "Undo (Ctrl+Z)",
    redo: "Redo (Ctrl+Shift+Z)",
    fullscreen: "Fullscreen",
    exitFullscreen: "Exit fullscreen (Esc)",
  },

  /** keys and the key signature */
  key: {
    major: (tonic: string) => `${tonic} major`,
    minor: (tonic: string) => `${tonic} minor`,
    /** headings in the list of keys */
    majorKeys: "Major",
    minorKeys: "Minor",
    /** the clef, in very small print on the staff */
    treble: "treble",
    bass: "bass",
    /** tooltip of the key signature; `count` sharps or flats, `other` is the clef a click switches to */
    signature: (key: string, count: number, type: "#" | "b" | "", other: "treble" | "bass") =>
      `${key}: ${count ? `${count} ${type === "#" ? "sharp" : "flat"}${count > 1 ? "s" : ""}` : "no accidentals"} — click for ${other} clef`,
    noAccidentals: "no ♯/♭",
  },

  /** adding, changing and moving chords, and changing lyrics: the popover and the bar at the bottom */
  chord: {
    placeholder: "Chord, e.g. Em",
    add: "Add",
    change: "Change",
    remove: "Remove",
    germanNames: "German names (h→Bm, B→Bb, fis→F#m)",
    notAChord: "Doesn't look like a chord name",
    /** buttons that move the place of the chord being added */
    cursorLeft: "Cursor one letter left",
    cursorRight: "Cursor one letter right",
    /** the field with the lyrics of one line (for screen readers), and its button */
    lyrics: "Lyrics of this line",
    done: "Done",
    /** the bar at the bottom while a chord is dragged, on touch screens and with a mouse */
    dropToCancel: "Drop here to cancel",
    dropOrEscToCancel: "Drop here or press Esc to cancel",
    /** next to the dragged chord when dropping it changes nothing */
    staysHere: "Stays here",
    previousWord: "Previous word (Shift+←)",
    left: "One letter left (←)",
    right: "One letter right (→)",
    nextWord: "Next word (Shift+→)",
    lineAbove: "Line above (↑)",
    lineBelow: "Line below (↓)",
    changeChord: "Change chord (Enter)",
    removeChord: "Remove chord (Del)",
    bassInChord: "Bass note (a chord tone)",
    bassNotInChord: "Bass note (not in the chord)",
  },

  /** names of sections without a label of their own; verses are numbered */
  sections: {
    verse: "Verse",
    chorus: "Chorus",
    bridge: "Bridge",
    part: "Part",
    tab: "Tab",
    grid: "Grid",
  },

  /** labels of the metadata lines under the title, by ChordPro directive; others show their own name */
  meta: {
    artist: "Artist",
    author: "Author",
    composer: "Composer",
    lyricist: "Lyricist",
    arranger: "Arranger",
    copyright: "Copyright",
    album: "Album",
    year: "Year",
    key: "Key",
    capo: "Capo",
    tempo: "Tempo",
    time: "Time",
    duration: "Duration",
  },

  newSong: {
    heading: "New song",
    title: "Title",
    folder: "Folder",
    fileName: "File name",
    /** file name of a song without a title */
    untitled: "New song",
    hint: "Text: plain lyrics, chords written above the lyrics, or ChordPro.",
    placeholder: "Paste or type the song here…",
    sections: "Paragraphs become verses",
    sectionsDesc: "Headings like “Chorus:”, “Refrain”, “[Bridge]” start that section.",
    splitSlashes: "Song-sheet slashes",
    splitSlashesDesc: "“/” is a line break, “//” starts a new section.",
    german: "German chord names",
    germanDesc: "h→Bm, B→Bb, fis→F#m.",
    preview: "Preview ChordPro",
    create: "Create",
    nameMissing: "Enter a file name (without folders).",
    nameTaken: "A file with this name already exists.",
    created: (path: string) => `Created ${path}`,
  },

  dialog: {
    ok: "OK",
    cancel: "Cancel",
  },

  search: {
    placeholder: "Search song text, titles and artists",
    nothing: (folder: string) => `No song in “${folder}” contains these words.`,
    noFolder: (folder: string) => `The songs folder “${folder}” doesn't exist. Set it in the plugin settings.`,
    navigate: "to navigate",
    open: "to open",
    dismiss: "to dismiss",
  },

  properties: {
    readOnly: "Song properties are ChordPro lines: edit {artist: …} or {meta: name value} in the song.",
  },

  pdf: {
    askTitle: "Download the PDF engine?",
    askOutdated: "The PDF engine in the plugin folder doesn't match this plugin version.",
    ask: (chordpro: string, mb: number) => `PDF export runs ChordPro ${chordpro} inside Obsidian. Its files (${mb} MB) are downloaded once from the plugin's GitHub releases and stored in the plugin folder.`,
    askDownload: "Download",
    downloading: (mb: number) => `Downloading the PDF engine (${mb} MB)…`,
    downloadingFile: (mb: number, file: number, files: number) => `Downloading the PDF engine (${mb} MB), file ${file} of ${files}…`,
    downloadFailed: (reason: string) => `Could not download the PDF engine: ${reason}`,
    wrongSize: (file: string, expected: number, got: number) => `${file}: expected ${expected} bytes, got ${got}`,
    wrongChecksum: (file: string) => `${file}: checksum mismatch, not saved`,
    installed: "PDF engine installed.",
    rendering: "Rendering PDF…",
    renderingFirst: "Rendering PDF… (starting the ChordPro engine)",
    written: (path: string) => `PDF written to ${path}`,
    failed: (reason: string) => `PDF export failed:\n${reason}`,
    notInstalled: (files: string) => `The PDF engine is not installed (missing or outdated: ${files}).`,
    outdated: (files: string) => `The installed PDF engine doesn't match this plugin version (${files}).`,
    workerFailed: (reason: string) => `PDF worker failed: ${reason}`,
    workerCantStart: (reason: string) => `This device can't start the PDF worker: ${reason}`,
    workerNotRunning: "PDF worker is not running",
    unknownError: "unknown error",
  },
};

/** All text of the plugin, by group. */
export type Strings = typeof en;
