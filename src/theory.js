// Pure music theory helpers: chord tones, keys, key signatures, transposition.
// Notes are {letter: "C".."B", acc: -2..2}. No DOM; tested by obsidian-plugin/test/unit.mjs.

const LETTERS = ["C", "D", "E", "F", "G", "A", "B"];
const NAT = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const SHARP_ORDER = ["F", "C", "G", "D", "A", "E", "B"];
const FLAT_ORDER = ["B", "E", "A", "D", "G", "C", "F"];
// major keys by number of fifths (-7 = Cb … +7 = C#)
const MAJOR_BY_FIFTHS = { "-7": "Cb", "-6": "Gb", "-5": "Db", "-4": "Ab", "-3": "Eb", "-2": "Bb", "-1": "F",
  0: "C", 1: "G", 2: "D", 3: "A", 4: "E", 5: "B", 6: "F#", 7: "C#" };
const FIFTHS_OF_MAJOR = Object.fromEntries(Object.entries(MAJOR_BY_FIFTHS).map(([f, n]) => [n, +f]));

// ------------------------------------------------------------------ notes

export function parseNote(s) {
  const m = /^([A-Ga-g])(##|bb|#|b|♯|♭)?/.exec(s);
  if (!m) return null;
  const a = m[2] ?? "";
  const acc = { "": 0, "#": 1, "♯": 1, "##": 2, b: -1, "♭": -1, bb: -2 }[a];
  return { letter: m[1].toUpperCase(), acc, len: m[0].length };
}

export const pc = (n) => (((NAT[n.letter] + n.acc) % 12) + 12) % 12;

/** English ("F#", "Bb") or German ("Fis", "B", "H", "Es") note name. */
export function noteName(n, german = false) {
  if (!german) return n.letter + (n.acc > 0 ? "#".repeat(n.acc) : "b".repeat(-n.acc));
  if (n.letter === "B") return ["Heses", "B", "H", "His", "Hisis"][n.acc + 2];
  if (n.acc > 0) return n.letter + "is".repeat(n.acc);
  if (n.acc < 0) {
    const base = n.letter === "E" || n.letter === "A" ? n.letter + "s" : n.letter + "es";
    return base + "es".repeat(-n.acc - 1);
  }
  return n.letter;
}

/** Display form with ♯/♭ glyphs. */
export function prettyNote(n, german = false) {
  return german ? noteName(n, true) : noteName(n).replace(/#/g, "♯").replace(/b/g, "♭");
}

/** The note `degree` (1-based, letters) and `semis` semitones above `root`. */
export function spell(root, degree, semis) {
  const letter = LETTERS[(LETTERS.indexOf(root.letter) + degree - 1 + 700) % 7];
  let acc = (((pc(root) + semis - NAT[letter]) % 12) + 12) % 12;
  if (acc > 6) acc -= 12;
  return { letter, acc };
}

/** Same pitch, spelled with at most one accidental, preferring sharps or flats. */
export function simplify(n, preferFlats = false) {
  if (Math.abs(n.acc) <= 1 && !(n.acc === 1 && ["E", "B"].includes(n.letter)) && !(n.acc === -1 && ["F", "C"].includes(n.letter))) return n;
  const p = pc(n);
  const names = preferFlats ? ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"]
    : ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const r = parseNote(names[p]);
  return { letter: r.letter, acc: r.acc };
}

// ----------------------------------------------------------------- chords

const CHORD_RE = /^\(?([A-G](?:#|b)?)([^/]*?)(?:\/([A-G](?:#|b)?))?\)?$/;

export function parseChord(name) {
  const m = CHORD_RE.exec((name ?? "").trim());
  if (!m) return null;
  const root = parseNote(m[1]);
  const bass = m[3] ? parseNote(m[3]) : null;
  return { root: strip(root), suffix: m[2], bass: bass && strip(bass) };
}
const strip = (n) => ({ letter: n.letter, acc: n.acc });

/** Intervals of a chord suffix as [degree, semitones] pairs, in display order. */
export function chordIntervals(suffix) {
  const s = suffix.replace(/[()]/g, "");
  let third = [3, 4], fifth = [5, 7];
  const ext = [];
  const minor = /^(m(?!aj)|min|-(?!\d))/.test(s);
  if (minor) third = [3, 3];
  if (/dim|°/.test(s)) {
    third = [3, 3]; fifth = [5, 6];
    if (/7/.test(s)) ext.push([7, 9]);
  } else if (/ø|m7b5/.test(s)) {
    third = [3, 3]; fifth = [5, 6]; ext.push([7, 10]);
  } else {
    if (/aug|\+|#5/.test(s)) fifth = [5, 8];
    if (/b5/.test(s)) fifth = [5, 6];
    if (/^5$/.test(s)) third = null;
    if (/sus2|^2$|^m?2$/.test(s)) { third = null; ext.push([2, 2]); }
    else if (/sus4|sus(?!\d)|(^|[^\d])4/.test(s) && !/add4/.test(s)) third = [4, 5];
    if (/add4/.test(s)) ext.push([4, 5]);
    if (/(^|[^\d#b])6/.test(s) && !/13/.test(s)) ext.push([6, 9]);
    const maj7 = /maj|M7|j7|Δ/.test(s);
    const add = /add(9|2)/.test(s);
    const has = (d) => new RegExp(`(^|[^\\d#b])${d}(?!\\d)`).test(s.replace(/add\d+/g, ""));
    const seventh = has(7) || has(9) || has(11) || has(13);
    if (seventh) ext.push([7, maj7 ? 11 : 10]);
    else if (maj7 && /maj$|^M$/.test(s)) ext.push([7, 11]);
    if (add) ext.push([9, 2]);
    if (has(9) || has(11) || has(13)) ext.push([9, /b9/.test(s) ? 1 : /#9/.test(s) ? 3 : 2]);
    else if (/b9/.test(s)) ext.push([9, 1]);
    else if (/#9/.test(s)) ext.push([9, 3]);
    if (has(11) || /#11/.test(s)) ext.push([11, /#11/.test(s) ? 6 : 5]);
    if (has(13)) ext.push([13, /b13/.test(s) ? 8 : 9]);
  }
  const order = (d) => ({ 1: 0, 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 7: 6, 9: 7, 11: 8, 13: 9 })[d];
  return [[1, 0], third, fifth, ...ext].filter(Boolean).sort((a, b) => order(a[0]) - order(b[0]));
}

/**
 * Tones of a chord name: {tones: Note[], bass: Note|null, bassInChord: bool}
 * or null if the name isn't a recognised chord.
 */
export function chordTones(name) {
  const c = parseChord(name);
  if (!c) return null;
  const tones = chordIntervals(c.suffix).map(([d, s]) => spell(c.root, d, s));
  const bassInChord = !c.bass || tones.some((t) => pc(t) === pc(c.bass));
  return { tones, bass: c.bass, bassInChord };
}

// ------------------------------------------------------------------- keys

/** Parse "A", "F#m", "Bbm", "A-Dur", "fis-Moll", "a minor" → {tonic, minor} or null. */
export function parseKey(str) {
  if (!str) return null;
  const s = str.trim();
  const m = /^([A-Ha-h])(is|es|s|#|b|♯|♭)?\s*-?\s*(m(?!aj)|min|minor|moll|dur|major|maj)?\b/i.exec(s);
  if (!m) return null;
  let letter = m[1], a = m[2] ?? "";
  const german = /^(is|es|s)$/.test(a) || /moll|dur/i.test(m[3] ?? "") || /^[Hh]$/.test(letter);
  let acc = { "": 0, "#": 1, "♯": 1, is: 1, b: -1, "♭": -1, es: -1, s: -1 }[a];
  let L = letter.toUpperCase();
  if (german && L === "H") L = "B";
  else if (german && L === "B" && acc === 0) acc = -1;
  const q = (m[3] ?? "").toLowerCase();
  const minor = /^(m|min|minor|moll)$/.test(q) || (!q && german && letter === letter.toLowerCase());
  return { tonic: { letter: L, acc }, minor };
}

/** The relative major tonic of a key. */
export function majorTonic(key) {
  return key.minor ? spell(key.tonic, 3, 3) : key.tonic;
}

/** {count, type: "#"|"b"|"", notes: Note[]}; respells odd keys (e.g. D# major) enharmonically. */
export function keySignature(key) {
  const name = noteName(majorTonic(key));
  let f = FIFTHS_OF_MAJOR[name];
  if (f === undefined) f = FIFTHS_OF_MAJOR[noteName(simplify(majorTonic(key), true))] ?? FIFTHS_OF_MAJOR[noteName(simplify(majorTonic(key)))] ?? 0;
  const count = Math.abs(f);
  const order = f >= 0 ? SHARP_ORDER : FLAT_ORDER;
  return {
    count, type: f > 0 ? "#" : f < 0 ? "b" : "",
    notes: order.slice(0, count).map((l) => ({ letter: l, acc: f > 0 ? 1 : -1 })),
  };
}

export function keyName(key, german = false) {
  if (!german) return prettyNote(key.tonic) + (key.minor ? " minor" : " major");
  const n = noteName(key.tonic, true);
  return key.minor ? n.toLowerCase() + "-Moll" : n + "-Dur";
}

/** ChordPro {key} value: "A", "F#m". */
export const keyValue = (key) => noteName(key.tonic) + (key.minor ? "m" : "");

/** The 12 usual keys of a mode, spelled as in practice (Bb not A#, F# not Gb …). */
export function commonKeys(minor) {
  const maj = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
  const min = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "G#", "A", "Bb", "B"];
  return (minor ? min : maj).map((n) => ({ tonic: strip(parseNote(n)), minor }));
}

/**
 * Guess the key from chord names (in song order). Scores how many chords are
 * diatonic in each key, with bonuses for starting / ending on the tonic.
 * Returns a key or null.
 */
export function detectKey(chordNames) {
  const chords = chordNames.map(parseChord).filter(Boolean).map((c) => {
    const iv = chordIntervals(c.suffix);
    const third = iv.find((x) => x[0] === 3);
    return { root: pc(c.root), q: !third ? "?" : third[1] === 3 ? (iv.some((x) => x[0] === 5 && x[1] === 6) ? "d" : "m") : "M", note: c.root };
  });
  if (!chords.length) return null;
  const flats = chordNames.join(" ").match(/[A-G]b/g)?.length ?? 0;
  const sharps = chordNames.join(" ").match(/[A-G]#/g)?.length ?? 0;
  let best = null;
  for (const key of [...commonKeys(false), ...commonKeys(true)]) {
    const t = pc(key.tonic);
    const M = key.minor ? (t + 3) % 12 : t; // relative major
    const dia = [[M, "M"], [M + 2, "m"], [M + 4, "m"], [M + 5, "M"], [M + 7, "M"], [M + 9, "m"], [M + 11, "d"]]
      .map(([p, q]) => [p % 12, q]);
    const fits = (c) => dia.some(([p, q]) => p === c.root && (q === c.q || c.q === "?" || (q === "d" && c.q === "m")));
    const harmonicV = (c) => key.minor && c.root === (t + 7) % 12 && c.q !== "m"; // V in minor
    const isTonic = (c) => c.root === t && (c.q === "?" || c.q === (key.minor ? "m" : "M"));
    let score = chords.reduce((s, c) => s + (fits(c) ? 1 : harmonicV(c) ? 0.5 : -1), 0);
    if (isTonic(chords[0])) score += 3;
    if (isTonic(chords[chords.length - 1])) score += 2;
    score += chords.filter(isTonic).length * 0.5;
    if (!key.minor) score += 0.5; // most songs are in major
    else if (!isTonic(chords[0])) score -= 1.5; // minor songs usually start on the tonic
    if (!best || score > best.score) best = { key, score };
  }
  const k = best.key;
  // spell the tonic the way the song does (F# vs Gb, C#m vs Dbm)
  const used = chords.find((c) => c.root === pc(k.tonic));
  if (used && Math.abs(used.note.acc) <= 1) k.tonic = used.note;
  else if (flats > sharps) k.tonic = simplify(k.tonic, true);
  return k;
}

// ---------------------------------------------------------- transposition

/**
 * Build a transposer from key `from` to key `to`. Notes move by the interval
 * between the tonics, keeping letter steps so spelling follows the new key
 * (C# in A becomes E in C); odd results fall back to the new key's accidentals.
 */
export function transposer(from, to) {
  const semis = (((pc(to.tonic) - pc(from.tonic)) % 12) + 12) % 12;
  const steps = (LETTERS.indexOf(to.tonic.letter) - LETTERS.indexOf(from.tonic.letter) + 7) % 7;
  const preferFlats = keySignature(to).type === "b";
  const move = (n) => {
    const letter = LETTERS[(LETTERS.indexOf(n.letter) + steps) % 7];
    let acc = (((pc(n) + semis - NAT[letter]) % 12) + 12) % 12;
    if (acc > 6) acc -= 12;
    return simplify({ letter, acc }, preferFlats);
  };
  return (name) => {
    const c = parseChord(name);
    if (!c) return name;
    const paren = /^\(.*\)$/.test(name.trim());
    const out = noteName(move(c.root)) + c.suffix + (c.bass ? "/" + noteName(move(c.bass)) : "");
    return paren ? `(${out})` : out;
  };
}

/** Key `semis` semitones away, spelled as a common key of the same mode. */
export function shiftKey(key, semis) {
  const p = (((pc(key.tonic) + semis) % 12) + 12) % 12;
  return commonKeys(key.minor).find((k) => pc(k.tonic) === p);
}
