// Unit tests for src/chordpro.ts and src/theory.ts. Run: npm test
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import * as cp from "../src/chordpro.ts";

const here = dirname(fileURLToPath(import.meta.url));
const songDirs = [join(here, "fixtures", "songs"), join(here, "..", "wasm", "trace")];
let n = 0;
const test = (name, fn) => { fn(); n++; };

// 1. Round trip: every fixture song serializes back byte-identical.
function* walk(d) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (f.endsWith(".cho")) yield p;
  }
}
let files = 0;
for (const f of songDirs.flatMap((d) => [...walk(d)])) {
  const src = readFileSync(f, "utf8");
  assert.equal(cp.serialize(cp.parse(src)), src, `round trip ${f}`);
  files++;
}

test("parse lyric", () => {
  const l = cp.parseLyric("ge[Em]sungen [Bm]wird[A]");
  assert.equal(l.text, "gesungen wird");
  assert.deepEqual(l.chords, [{ pos: 2, name: "Em" }, { pos: 9, name: "Bm" }, { pos: 13, name: "A" }]);
});

test("insert / move / remove", () => {
  const l = cp.parseLyric("Hallo Welt");
  cp.insertChord(l, 6, "G");
  cp.insertChord(l, 0, "C");
  cp.insertChord(l, 6, "D"); // after existing G at same pos
  assert.equal(cp.serializeLine(l), "[C]Hallo [G][D]Welt");
  const other = cp.parseLyric("zweite");
  cp.moveChord(l, 1, other, 99); // clamps to end
  assert.equal(cp.serializeLine(l), "[C]Hallo [D]Welt");
  assert.equal(cp.serializeLine(other), "zweite[G]");
  cp.removeChord(l, 0);
  assert.equal(cp.serializeLine(l), "Hallo [D]Welt");
});

test("editing lyrics: chords stay with their letters", () => {
  const edit = (raw, text) => cp.serializeLine(cp.editLyrics(cp.parseLyric(raw), text));
  const line = "[G]Grünes das [D]Land[A]";
  assert.equal(edit(line, "Grünes das Land"), line);
  assert.equal(edit(line, "O grünes das Land"), "O [G]grünes das [D]Land[A]");
  assert.equal(edit(line, "Grünes, weites das Land"), "[G]Grünes, weites das [D]Land[A]");
  assert.equal(edit(line, "Grünes das schöne Land"), "[G]Grünes das schöne [D]Land[A]");
  assert.equal(edit(line, "Grünes das Meer"), "[G]Grünes das [D]Meer[A]"); // another word in its place
  assert.equal(edit(line, "Grünes Land"), "[G]Grünes [D]Land[A]");
  assert.equal(edit(line, "Grünes das"), "[G]Grünes das[D][A]"); // its word deleted: at the end
  assert.equal(edit(line, "Grünes das Land heute"), "[G]Grünes das [D]Land[A] heute");
  // corrections at both ends don't disturb the chord between them
  assert.equal(edit("teh green [D]hills of hoem", "the green hills of home"), "the green [D]hills of home");
  // chords typed into the text; several chords on one letter keep their order
  assert.equal(edit("Hallo [G][D]Welt", "Hal[C]lo schöne Welt"), "Hal[C]lo schöne [G][D]Welt");
  assert.equal(edit("[A][D]", "la"), "[A][D]la");
  assert.equal(edit("[G]Hallo", ""), "[G]");
  const l = cp.parseLyric(line);
  cp.editLyrics(l, "x");
  assert.equal(cp.serializeLine(l), line, "the line itself is not changed");
});

test("chord-only line", () => {
  const l = cp.parseLyric("[A][D][E][A]");
  assert.equal(l.text, "");
  assert.equal(cp.serializeLine(l), "[A][D][E][A]");
});

test("wordJump", () => {
  const t = "eins zwei  drei";
  assert.equal(cp.wordJump(t, 0, 1), 5);
  assert.equal(cp.wordJump(t, 5, 1), 11);
  assert.equal(cp.wordJump(t, 11, -1), 5);
  assert.equal(cp.wordJump(t, 7, -1), 5);
  assert.equal(cp.wordJump(t, 5, -1), 0);
});

test("german chord names", () => {
  const cases = { h: "Bm", H: "B", B: "Bb", fis: "F#m", Cis: "C#", Es: "Eb", As: "Ab", "e/cis": "Em/C#",
    "H7": "B7", "D/Fis": "D/F#", "Asus4": "Asus4", "g": "Gm", "a7": "Am7", "C": "C", "Am": "Am", "H/Dis": "B/D#" };
  for (const [g, e] of Object.entries(cases)) assert.equal(cp.germanToEnglish(g), e, g);
  // English accidentals typed among German names
  for (const [g, e] of Object.entries({ Bb: "Bb", Bbm7: "Bbm7", "G/Bb": "G/Bb", "f#": "F#m", "f#m": "F#m", "F#m": "F#m", eb: "Ebm", Eb7: "Eb7" })) assert.equal(cp.germanToEnglish(g), e, g);
  // annotations are text
  for (const t of ["*Intro/Bridge", "*a/b", "*leise (h)"]) assert.equal(cp.germanToEnglish(t), t);
});

test("isChordName / isChordLine", () => {
  for (const c of ["A", "F#m", "Bb", "C#m7", "Dsus4", "Gmaj7", "D/F#", "Cadd9", "fis", "H7", "Em/D", "A4"]) assert.ok(cp.isChordName(c), c);
  for (const w of ["Hallo", "Lord", "I", "the", "Herr"]) assert.ok(!cp.isChordName(w), w);
  assert.ok(cp.isChordName("*(to Bridge:") && cp.isAnnotation("*(to Bridge:") && !cp.isAnnotation("G"));
  assert.ok(cp.isChordLine("G    D   Em  C"));
  assert.ok(cp.isChordLine("| G | D | x2"));
  assert.ok(!cp.isChordLine("Amazing grace how sweet"));
});

test("import chords over lyrics", () => {
  const src = "Verse 1\nG       D\nAmazing grace\n\nChorus:\nC     G\nHow sweet the sound\nA D E A\n";
  const out = cp.importText(src, { title: "Test" });
  assert.equal(out,
    "{title: Test}\n{start_of_verse}\n[G]Amazing [D]grace\n{end_of_verse}\n\n" +
    "{start_of_chorus}\n[C]How sw[G]eet the sound\n[A] [D] [E] [A]\n{end_of_chorus}\n");
});

test("import plain text with slashes", () => {
  const out = cp.importText("Stille Nacht / heilige Nacht // Alles schläft", { title: "W", splitSlashes: true });
  assert.equal(out, "{title: W}\n{start_of_verse}\nStille Nacht\nheilige Nacht\n{end_of_verse}\n\n{start_of_verse}\nAlles schläft\n{end_of_verse}\n");
});

test("import keeps chordpro, converts german", () => {
  const out = cp.importText("{start_of_verse}\n[h]Hallo [Fis]Welt\n{end_of_verse}", { title: "X", german: true });
  assert.equal(out, "{title: X}\n{start_of_verse}\n[Bm]Hallo [F#]Welt\n{end_of_verse}\n");
});

test("splitSlashes leaves chords alone", () => {
  assert.equal(cp.splitSlashes("a [D/F#]b / c"), "a [D/F#]b\nc");
});

test("fileNameFor", () => {
  assert.equal(cp.fileNameFor("Grosser Gott, wir loben dich", 7), "07_Grosser Gott wir loben dich.cho");
  assert.equal(cp.fileNameFor("?", 1), "01_New song.cho");
  assert.equal(cp.fileNameFor("", 1, "Neues Lied"), "01_Neues Lied.cho");
});

console.log(`ok: ${files} songs round-trip, ${n} tests passed`);

// ---------------------------------------------------------------- theory
import * as th from "../src/theory.ts";
import { de } from "../src/i18n/de.ts";
const tones = (c, g) => { const t = th.chordTones(c); return t.tones.map((n) => th.noteName(n, g)).join(" ") + (t.bass && !t.bassInChord ? " /" + th.noteName(t.bass, g) : t.bass ? " /" + th.noteName(t.bass, g) + "*" : ""); };
test("chord tones", () => {
  const cases = {
    C: "C E G", Em: "E G B", "F#m": "F# A C#", Bb: "Bb D F", B7: "B D# F# A", Gmaj7: "G B D F#",
    C4: "C F G", Dsus4: "D G A", Asus2: "A B E", A9: "A C# E G B", Cadd9: "C E G D", Am7: "A C E G",
    "Bdim": "B D F", "A/C#": "A C# E /C#*", "D/F#": "D F# A /F#*", "Em/D": "E G B /D", "C#m": "C# E G#",
    Eb: "Eb G Bb", Ab: "Ab C Eb", "Dm/F": "D F A /F*", A4: "A D E", Em7: "E G B D", E7: "E G# B D", G6: "G B D E",
    "Bm7b5": "B D F A", "A(A)": "A C# E", "F(gsus)": "F A C", "E(B7)": "E G# B", "F#/A#": "F# A# C# /A#*", "G#/B": "G# B# D# /B",
  };
  for (const [c, e] of Object.entries(cases)) assert.equal(tones(c), e, c);
  assert.equal(tones("Bb", true), "B D F");
  assert.equal(tones("B7", true), "H Dis Fis A");
  assert.equal(tones("Ab", true), "As C Es");
});
test("german chord names for display", () => {
  const cases = {
    B: "H", Bm: "Hm", B7: "H7", Bsus: "Hsus", "B+": "H+", "Bm7b5": "Hm7b5", "B6/9": "H6/9", "G/B": "G/H", "B/D#": "H/Dis", "(G/B)": "(G/H)", "(B": "(H", "G/B)": "G/H)",
    Bb: "B", Bbm: "Bm", Bbsus: "Bsus", "(Bb)": "(B)", "Bb/D": "B/D", "Eb/Bb": "Es/B", "F#/Bb": "Fis/B", "Bb/B": "B/H",
    "A(bm)": "A(hm)", "E(b)": "E(h)", "E(B/D#)": "E(H/Dis)", "E(B/D#)/B": "E(H/Dis)/H", "D(b/f#)": "D(h/fis)", "B7(b5)": "H7(b5)", "E(Bb)": "E(B)", "F(gsus)": "F(gsus)",
    "B2(no3)": "H2(no3)", "(B2(no3))": "(H2(no3))", "B(4)": "H(4)", "E(B)": "E(H)", "A(A)": "A(A)", "B#m7": "Hism7", "B♭7": "B7",
    "F#m": "Fism", "C#°": "Cis°", "A/C#": "A/Cis", Ab: "As", Absus4: "Assus4", Asus4: "Asus4", Eb: "Es", Ebsus: "Essus", Esus: "Esus", Db: "Des", Gbm: "Gesm", FM: "FM",
    Am7: "Am7", "C(dm)": "C(dm)", D: "D",
  };
  for (const [e, g] of Object.entries(cases)) {
    assert.equal(th.germanChord(e), g, e);
    if (e !== "B♭7") assert.equal(cp.germanToEnglish(g), e, `${g} read back`);
  }
  // not chords
  for (const t of ["*(to Bridge:", "*B", "Bridge", "Bass", "Break", "N.C.", "(N.C.)", "", "H7", "fis"]) assert.equal(th.germanChord(t), t);
});
test("keys & signatures", () => {
  const sig = (k) => { const s = th.keySignature(th.parseKey(k)); return s.count + s.type + " " + s.notes.map((n) => th.noteName(n)).join(" "); };
  assert.equal(sig("A"), "3# F# C# G#");
  assert.equal(sig("A-Dur"), "3# F# C# G#");
  assert.equal(sig("F#m"), "3# F# C# G#");
  assert.equal(sig("fis-Moll"), "3# F# C# G#");
  assert.equal(sig("Dm"), "1b Bb");
  assert.equal(sig("Eb"), "3b Bb Eb Ab");
  assert.equal(sig("C"), "0 ");
  assert.equal(sig("h"), "2# F# C#");
  for (const [k, v] of Object.entries({ "F#": "F#", "C#": "C#", "F♯": "F#", "B♭": "Bb", "F# major": "F#", "F#-Dur": "F#", "G (capo 2)": "G" })) assert.equal(th.keyValue(th.parseKey(k)), v, k);
  for (const k of [...th.commonKeys(false), ...th.commonKeys(true)]) assert.deepEqual(th.parseKey(th.keyValue(k)), k);
  assert.equal(th.parseKey("Abend"), null);
  assert.equal(th.keyName(th.parseKey("F#m"), true), "fis-Moll");
  assert.equal(th.keyName(th.parseKey("Bb"), true), "B-Dur");
  assert.equal(th.keyName(th.parseKey("A")), "A major");
  assert.equal(th.keyName(th.parseKey("F#m"), false, de.key), "F♯-Moll");
});
test("detect key", () => {
  const k = (cs) => th.keyValue(th.detectKey(cs));
  assert.equal(k(["G", "D", "Em", "Bm", "C", "G", "D"]), "G");
  assert.equal(k(["Dm", "C", "Dm", "C", "Bb", "A", "Dm"]), "Dm");
  assert.equal(k(["A", "C#", "D", "C#", "F#m", "D", "A", "D", "E"]), "A");
  assert.equal(k(["Ab", "Eb/G", "Fm", "Db", "Ab"]), "Ab");
  assert.equal(k(["Em", "C", "D", "Em", "C", "D", "B", "Em"]), "Em");
});
test("transpose", () => {
  const t = th.transposer(th.parseKey("A"), th.parseKey("C"));
  assert.deepEqual(["A", "C#m", "F#m", "E7", "D/F#", "A/C#", "Bm7", "G#dim"].map(t), ["C", "Em", "Am", "G7", "F/A", "C/E", "Dm7", "Bdim"]);
  const u = th.transposer(th.parseKey("G"), th.parseKey("Eb"));
  assert.deepEqual(["G", "D", "Em", "Bm", "C", "B7"].map(u), ["Eb", "Bb", "Cm", "Gm", "Ab", "G7"]);
  const v = th.transposer(th.parseKey("D"), th.parseKey("E"));
  assert.deepEqual(["D", "A", "Bm", "G", "Bb"].map(v), ["E", "B", "C#m", "A", "C"]);
  assert.equal(v("*G here"), "*G here"); // annotations are not transposed
  // chords in brackets move along, in the case they are written in; (add9), (b5) are no chords
  assert.deepEqual(["A(A)", "F#m(E/G#)/A", "G(am)", "Dm(f#)", "E(gsus)", "A7(b5)", "A(add9)", "A(dim)", "(A(D))", "A(D)(E)"].map(v),
    ["B(B)", "G#m(F#/A#)/B", "A(bm)", "Em(g#)", "F#(asus)", "B7(b5)", "B(add9)", "B(dim)", "(B(E))", "B(E)(F#)"]);
  assert.deepEqual(["A2(no3)", "(A2(no3))", "(D/F#)", "D(4)", "(A", "D/A)"].map(v), ["B2(no3)", "(B2(no3))", "(E/G#)", "E(4)", "(B", "E/B)"]); // brackets kept
  assert.equal(th.keyValue(th.shiftKey(th.parseKey("A"), 1)), "Bb");
  assert.equal(th.keyValue(th.shiftKey(th.parseKey("Em"), -1)), "Ebm");
});
test("chord numbers", () => {
  // raised parts in <>
  const num = (key) => { const f = th.chordNumbers(th.parseKey(key)); return (c) => f(c)?.map((p) => (p.sup ? `<${p.text}>` : p.text)).join("") ?? null; };
  const check = (key, cases) => { for (const [c, e] of Object.entries(cases)) assert.equal(num(key)(c), e, `${c} in ${key}`); };
  check("G", { G: "1", Am: "2-", Bm: "3-", C: "4", D: "5", Em: "6-", "F#dim": "7°", F: "♭7", Bb: "♭3", "C#dim": "♯4°", Ab: "♭2", "G#°": "♯1°", Eb: "♭6", A: "2" });
  // minor keys count from their relative major
  check("Am", { Am: "6-", Bdim: "7°", C: "1", Dm: "2-", Em: "3-", E7: "3<7>", F: "4", G: "5", "G#dim": "♯5°", "G/B": "5/7", "E/G#": "3/♯5" });
  check("F#m", { "F#m": "6-", D: "4", A: "1", E: "5" });
  check("Ebm", { Ebm: "6-", Gb: "1", "F#": "1", Cb: "4", B: "4", Bb7: "3<7>" });
  // what follows a number is raised, so it can't be read as part of it; the same symbols however the song writes them
  check("C", { G7: "5<7>", C5: "1<5>", C4: "1<4>", Cmaj7: "1<maj7>", CM7: "1<M7>", Am7: "6-<7>", Amin7: "6-<7>", "A-7": "6-<7>", "Am(maj7)": "6-<(maj7)>", Dsus4: "2<sus4>", "C6/9": "1<6/9>", "C6/9/E": "1<6/9>/3",
    "G7/B": "5<7>/7", "C/Bb": "1/♭7", "Bm7b5": "7-<7b5>", "Bø": "7ø", "Bdim7": "7°<7>", "B°7": "7°<7>", "G+": "5<+>", Gaug: "5<+>", "G+7/B": "5<+7>/7", "G7(b9)": "5<7(b9)>", "C2(no3)": "1<2(no3)>", "B♭7": "♭7<7>" });
  // brackets: chords in them are numbered, brackets around a chord stay on the line
  check("D", { "D(A7)": "1(5<7>)", "D(bm)": "1(6-)", "A(D/F#)": "5(1/3)", "G(asus)/B": "4(5<sus>)/6", "(D)": "(1)", "(A7)": "(5<7>)", "(A": "(5", "D/A)": "1/5)", "(A2(no3))": "(5<2(no3)>)" });
  // spellings that avoid Cb and Fb, or mix sharps and flats
  check("Eb", { B: "♭6", "B/F#": "♭6/♭3", "Ebm/F#": "1-/♭3", Bdim: "♯5°", Db: "♭7", Cb: "♭6" });
  check("G#m", { "G#m": "6-", Gdim: "♯5°", "D#7/G": "3<7>/♯5" });
  check("Db", { "C#": "1", "F#": "4", B: "♭7", E: "♭3" });
  check("A", { Db: "3", Gb: "6", Ab: "7" });
  check("F#", { Db: "5", Bb: "3", F: "7", B: "4", "E#dim": "7°" });
  check("C", { "G#": "♭6", "G#dim": "♯5°", Abdim: "♭6°", "D#°7": "♭3°<7>", "E/G#": "3/♯5", "B/D#": "7/♭3" });
  // the numbers don't depend on the key a song is played in
  const song = ["G", "D/F#", "Em7", "C", "F", "A7", "Bb", "Eb/G"];
  for (const k of th.commonKeys(false)) assert.deepEqual(song.map(th.transposer(th.parseKey("G"), k)).map(num(th.keyValue(k))), song.map(num("G")), th.keyValue(k));
  const minor = ["Em", "D/F#", "G", "C", "Am7", "B7/D#", "A", "D#dim"];
  for (const k of th.commonKeys(true)) assert.deepEqual(minor.map(th.transposer(th.parseKey("Em"), k)).map(num(th.keyValue(k))), minor.map(num("Em")), th.keyValue(k));
  assert.deepEqual(minor.map(num("Em")), minor.map(num("G")), "a minor key has the numbers of its relative major");
  for (const t of ["*(to Bridge:", "Bridge", "Bass", "N.C.", "", "H7", "fis"]) assert.equal(num("G")(t), null, t);
});
console.log("ok: theory");

// 4. styles.css uses no CSS multi-column / fragmentation (only partly supported by Obsidian 1.4.5):
// the view lays out its columns itself.
test("styles.css: no multi-column properties", () => {
  const css = readFileSync(join(here, "..", "styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const props = [...css.matchAll(/(?:^|[{;\s])(-(?:webkit|moz)-)?([a-z-]+)\s*:/g)].map((m) => m[2]);
  assert.ok(props.includes("display"), "found the properties");
  const bad = props.filter((p) => /^(columns|column-(count|width|gap|rule|rule-[a-z]+|fill|span)|break-(inside|before|after)|page-break-[a-z]+)$/.test(p));
  assert.deepEqual(bad, []);
});
// ---- song text search
import { normalize, indexSong, searchSongs } from "../src/text-search.ts";
test("search: normalize", () => {
  assert.equal(normalize("Ge-[x]sche - hen, ÜBER!"), "ge x schehen uber");
  assert.equal(normalize("be - stimme  nid"), "bestimme nid");
});
test("search: chords, hyphens and accents don't get in the way", () => {
  const songs = [
    indexSong("a/Mir wei.cho", "{title: Mir wei Jesus über allem gseh}\n{artist: Doug Horley}\n{start_of_chorus}\n[G]Mir weine gseh [D]mir weine gseh\n[Em]Mir wei Jesus ü[C]ber allem [G]gseh\n{end_of_chorus}\n"),
    indexSong("b/Gott.cho", "{title: Das ist unser Gott}\n[Am]Welch ein Wunder ist ge[G]sche-[D]hen\nGott hat sich uns of-[Em]fen-[D]bart\n"),
  ];
  const find = (q) => searchSongs(songs, q).map((h) => [h.entry.title, h.line?.li ?? null]);
  assert.deepEqual(find("Mir weine gseh"), [["Mir wei Jesus über allem gseh", 3]]);
  assert.deepEqual(find("uber allem"), [["Mir wei Jesus über allem gseh", 4]]); // title first, line of the phrase
  assert.deepEqual(find("geschehen"), [["Das ist unser Gott", 1]]);
  assert.deepEqual(find("geschehen gott offenbart"), [["Das ist unser Gott", 2]]); // all words, across lines: the line with most of them
  assert.deepEqual(find("horley"), [["Mir wei Jesus über allem gseh", 1]]);
  assert.deepEqual(find("wunder gseh"), []);
  assert.equal(songs[0].info, "Doug Horley");
});
// ---- languages
import * as i18n from "../src/i18n/index.ts";
import { en } from "../src/i18n/en.ts";
test("languages: Obsidian's language, its regional variants, else English", () => {
  const heading = (code) => { i18n.setLanguage(code); return i18n.ui.newSong.heading; };
  assert.equal(i18n.ui, en, "English before a language is set");
  assert.equal(heading("de"), "Neues Lied");
  assert.equal(heading("de-CH"), "Neues Lied");
  assert.equal(heading("DE"), "Neues Lied");
  for (const code of ["en", "en-GB", "xx", "", "constructor"]) assert.equal(heading(code), "New song", code);
  // a translation may be incomplete: the rest is English
  i18n.LANGUAGES["xy-ZZ"] = { newSong: { heading: "Ny" } };
  assert.equal(heading("xy-zz"), "Ny");
  assert.equal(heading("xy"), "New song");
  heading("xy-ZZ");
  assert.equal(i18n.ui.newSong.title, "Title");
  assert.equal(i18n.ui.dialog.cancel, "Cancel");
  delete i18n.LANGUAGES["xy-ZZ"];
  i18n.setLanguage("en");
});
test("languages: every translation has known texts of the right kind, with the values filled in", () => {
  const args = ["«1»", "«2»", "«3»", "«4»"];
  for (const [code, lang] of Object.entries(i18n.LANGUAGES)) {
    for (const [group, texts] of Object.entries(lang)) for (const [key, text] of Object.entries(texts)) {
      const at = `${code}: ${group}.${key}`, ref = en[group]?.[key];
      assert.equal(typeof text, typeof ref, at);
      if (typeof text === "string") { assert.ok(text.trim(), at); continue; }
      if (text === lang.key?.signature) continue; // its values are looked up, see below
      const used = (f) => args.filter((a) => f(...args).includes(a)).join();
      assert.equal(used(text), used(ref), at);
    }
  }
  assert.equal(de.settings.transpositionsCount(1), "1 Lied wird in einer anderen Tonart angezeigt als notiert.");
  assert.equal(de.key.signature("A-Dur", 3, "#", "bass"), "A-Dur: 3 Kreuze – klicken für Bassschlüssel");
  assert.equal(en.key.signature("A major", 3, "#", "bass"), "A major: 3 sharps — click for bass clef");
  assert.equal(en.key.signature("F major", 1, "b", "treble"), "F major: 1 flat — click for treble clef");
  assert.equal(en.key.signature("C major", 0, "", "bass"), "C major: no accidentals — click for bass clef");
});
console.log(`ok: styles, search, languages, ${n} tests total`);
