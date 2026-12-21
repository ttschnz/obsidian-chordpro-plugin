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
});

test("isChordName / isChordLine", () => {
  for (const c of ["A", "F#m", "Bb", "C#m7", "Dsus4", "Gmaj7", "D/F#", "Cadd9", "fis", "H7", "Em/D", "A4"]) assert.ok(cp.isChordName(c), c);
  for (const w of ["Hallo", "Lord", "I", "the", "Herr"]) assert.ok(!cp.isChordName(w), w);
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
});

console.log(`ok: ${files} songs round-trip, ${n} tests passed`);

// ---------------------------------------------------------------- theory
import * as th from "../src/theory.ts";
const tones = (c, g) => { const t = th.chordTones(c); return t.tones.map((n) => th.noteName(n, g)).join(" ") + (t.bass && !t.bassInChord ? " /" + th.noteName(t.bass, g) : t.bass ? " /" + th.noteName(t.bass, g) + "*" : ""); };
test("chord tones", () => {
  const cases = {
    C: "C E G", Em: "E G B", "F#m": "F# A C#", Bb: "Bb D F", B7: "B D# F# A", Gmaj7: "G B D F#",
    C4: "C F G", Dsus4: "D G A", Asus2: "A B E", A9: "A C# E G B", Cadd9: "C E G D", Am7: "A C E G",
    "Bdim": "B D F", "A/C#": "A C# E /C#*", "D/F#": "D F# A /F#*", "Em/D": "E G B /D", "C#m": "C# E G#",
    Eb: "Eb G Bb", Ab: "Ab C Eb", "Dm/F": "D F A /F*", A4: "A D E", Em7: "E G B D", E7: "E G# B D", G6: "G B D E",
    "Bm7b5": "B D F A", "F#/A#": "F# A# C# /A#*", "G#/B": "G# B# D# /B",
  };
  for (const [c, e] of Object.entries(cases)) assert.equal(tones(c), e, c);
  assert.equal(tones("Bb", true), "B D F");
  assert.equal(tones("B7", true), "H Dis Fis A");
  assert.equal(tones("Ab", true), "As C Es");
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
  assert.equal(th.keyName(th.parseKey("F#m"), true), "fis-Moll");
  assert.equal(th.keyName(th.parseKey("Bb"), true), "B-Dur");
  assert.equal(th.keyName(th.parseKey("A")), "A major");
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
  assert.equal(th.keyValue(th.shiftKey(th.parseKey("A"), 1)), "Bb");
  assert.equal(th.keyValue(th.shiftKey(th.parseKey("Em"), -1)), "Ebm");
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
console.log(`ok: styles, search, ${n} tests total`);
