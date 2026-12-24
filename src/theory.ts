// Pure music theory helpers: chord tones, keys, key signatures, transposition, chord numbers.
// Notes are {letter: "C".."B", acc: -2..2}. No DOM; tested by test/unit.mjs.

const LETTERS = ["C", "D", "E", "F", "G", "A", "B"] as const;

/** A note letter (English names: B is the note a semitone below C). */
export type Letter = (typeof LETTERS)[number];

/** A spelled note: letter plus accidentals (-2 = double flat … +2 = double sharp). */
export interface Note {
  letter: Letter;
  acc: number;
}

/** A key: tonic and mode. */
export interface Key {
  tonic: Note;
  minor: boolean;
}

/**
 * A parsed chord name: root, the rest of the name, and the bass of a slash chord.
 * open + root + suffix + "/" + bass + close is the name again.
 */
export interface ParsedChord {
  open: string;
  root: Note;
  suffix: string;
  bass: Note | null;
  close: string;
}

/** The notes of a chord; `bassInChord` is false when a slash bass is not a chord tone. */
export interface ChordTones {
  tones: Note[];
  bass: Note | null;
  bassInChord: boolean;
}

export interface KeySignature {
  count: number;
  type: "#" | "b" | "";
  notes: Note[];
}

/** A chord interval: [degree (1, 3, 5, 7, 9 …), semitones above the root]. */
type Interval = [degree: number, semis: number];

const isLetter = (s: string): s is Letter => (LETTERS as readonly string[]).includes(s);

const NAT: Record<Letter, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const SHARP_ORDER: Letter[] = ["F", "C", "G", "D", "A", "E", "B"];
const FLAT_ORDER: Letter[] = ["B", "E", "A", "D", "G", "C", "F"];
// major keys by number of fifths (-7 = Cb … +7 = C#)
const MAJOR_BY_FIFTHS: Record<string, string> = { "-7": "Cb", "-6": "Gb", "-5": "Db", "-4": "Ab", "-3": "Eb", "-2": "Bb", "-1": "F",
  0: "C", 1: "G", 2: "D", 3: "A", 4: "E", 5: "B", 6: "F#", 7: "C#" };
const FIFTHS_OF_MAJOR: Partial<Record<string, number>> = Object.fromEntries(Object.entries(MAJOR_BY_FIFTHS).map(([f, n]) => [n, +f]));

// ------------------------------------------------------------------ notes

/** Parse a note at the start of `s`; `len` is the number of characters read. */
export function parseNote(s: string): (Note & { len: number }) | null {
  const m = /^([A-Ga-g])(##|bb|#|b|♯|♭)?/.exec(s);
  if (!m) return null;
  const a = m[2] ?? "";
  const acc = ACCIDENTALS[a];
  const letter = m[1].toUpperCase();
  if (!isLetter(letter) || acc === undefined) return null; // (the pattern only matches these)
  return { letter, acc, len: m[0].length };
}
const ACCIDENTALS: Partial<Record<string, number>> = { "": 0, "#": 1, "♯": 1, "##": 2, b: -1, "♭": -1, bb: -2 };

/** Pitch class 0…11 (C = 0). */
export const pc = (n: Note): number => (((NAT[n.letter] + n.acc) % 12) + 12) % 12;

/** English ("F#", "Bb") or German ("Fis", "B", "H", "Es") note name. */
export function noteName(n: Note, german = false): string {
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
export function prettyNote(n: Note, german = false): string {
  return german ? noteName(n, true) : noteName(n).replace(/#/g, "♯").replace(/b/g, "♭");
}

/** The note `degree` (1-based, letters) and `semis` semitones above `root`. */
export function spell(root: Note, degree: number, semis: number): Note {
  const letter = LETTERS[(LETTERS.indexOf(root.letter) + degree - 1 + 700) % 7];
  let acc = (((pc(root) + semis - NAT[letter]) % 12) + 12) % 12;
  if (acc > 6) acc -= 12;
  return { letter, acc };
}

/** Same pitch, spelled with at most one accidental, preferring sharps or flats. */
export function simplify(n: Note, preferFlats = false): Note {
  if (Math.abs(n.acc) <= 1 && !(n.acc === 1 && ["E", "B"].includes(n.letter)) && !(n.acc === -1 && ["F", "C"].includes(n.letter))) return n;
  const p = pc(n);
  const names = preferFlats ? ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"]
    : ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const r = parseNote(names[p]);
  return r ? { letter: r.letter, acc: r.acc } : n;
}

// ----------------------------------------------------------------- chords

// (the suffix may contain a "/" only inside brackets: A(D/F#))
const CHORD_RE = /^(\(?)([A-G](?:#|b)?)((?:\([^()]*\)|[^/(]|\((?![^()]*\)))*?)(?:\/([A-G](?:#|b)?))?(\)?)$/;

export function parseChord(name: string | null | undefined): ParsedChord | null {
  const m = CHORD_RE.exec((name ?? "").trim());
  if (!m) return null;
  const root = parseNote(m[2]);
  const bass = m[4] ? parseNote(m[4]) : null;
  if (!root) return null; // (the pattern only matches notes)
  return { open: m[1], root: strip(root), suffix: m[3], bass: bass && strip(bass), close: m[5] };
}
const strip = (n: Note): Note => ({ letter: n.letter, acc: n.acc });

const NOTE = "[A-G](?:##|bb|#|b|♯|♭)?";
// what may follow the root of a chord; anything else ("Bridge", "Bass", "Break") is text, not a chord
const QUALITY = "(?:[Mm]aj|[Mm]in|dim|aug|sus|add|omit|no|alt|[mMjxø°Δ+#b♯♭,.\\d\\s)-]|\\/(?=\\d)|\\([^()]*\\))*";
const CHORD_NAME_RE = new RegExp(`^(\\s*\\(?)(${NOTE})(${QUALITY})(?:\\/(${NOTE})([)\\s]*))?$`);

/**
 * A chord name with German note names: B → H, Bbm7 → Bm7, F#m/C# → Fism/Cis (as ChordPro prints
 * them). Text that isn't a chord stays as it is. germanToEnglish() in chordpro.ts reads them back.
 */
export function germanChord(name: string): string {
  const m = CHORD_NAME_RE.exec(name);
  if (!m) return name;
  const note = (s: string): string => { const n = parseNote(s); return n ? noteName(n, true) : s; };
  return m[1] + note(m[2]) + replaceInnerChords(m[3], germanChord) + (m[4] ? "/" + note(m[4]) + m[5] : "");
}

/**
 * Replace the chords given in brackets after a chord, as in A(A), E(B/D#) or F(gsus), in its suffix.
 * `fn` gets the name with capitals; lower case is kept: (gsus) → (asus). Other brackets stay: (no3), (add9), (b5).
 */
function replaceInnerChords(suffix: string, fn: (name: string) => string): string {
  return suffix.replace(/\(([^()]*)\)/g, (all, inner: string) => {
    const name = innerChord(inner);
    if (name === null) return all;
    const out = fn(name);
    return `(${name !== inner ? out.replace(/(^|\/)[A-H]/g, (l) => l.toLowerCase()) : out})`;
  });
}

/** The chord in the text of a bracket after a chord, with capitals, or null: "gsus" → "Gsus", "no3" → null. */
function innerChord(inner: string): string | null {
  if (/^b+\d/.test(inner)) return null; // an altered note, not a B chord
  const name = /^[a-g]/.test(inner) ? inner.replace(/(^|\/)[a-g]/g, (l) => l.toUpperCase()) : inner;
  return CHORD_NAME_RE.test(name) ? name : null;
}

/** Intervals of a chord suffix as [degree, semitones] pairs, in display order. */
export function chordIntervals(suffix: string): Interval[] {
  const s = replaceInnerChords(suffix, () => "").replace(/[()]/g, "");
  let third: Interval | null = [3, 4], fifth: Interval = [5, 7];
  const ext: Interval[] = [];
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
    const has = (d: number) => new RegExp(`(^|[^\\d#b])${d}(?!\\d)`).test(s.replace(/add\d+/g, ""));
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
  const order = (d: number): number => DEGREE_ORDER[d];
  const root: Interval = [1, 0];
  return [root, third, fifth, ...ext].filter((x): x is Interval => !!x).sort((a, b) => order(a[0]) - order(b[0]));
}

const DEGREE_ORDER: Record<number, number> = { 1: 0, 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 7: 6, 9: 7, 11: 8, 13: 9 };

/** Tones of a chord name, or null if the name isn't a recognised chord. */
export function chordTones(name: string): ChordTones | null {
  const c = parseChord(name);
  if (!c) return null;
  const tones = chordIntervals(c.suffix).map(([d, s]) => spell(c.root, d, s));
  const bass = c.bass;
  const bassInChord = !bass || tones.some((t) => pc(t) === pc(bass));
  return { tones, bass: c.bass, bassInChord };
}

// ------------------------------------------------------------------- keys

/** Parse "A", "F#m", "Bbm", "A-Dur", "fis-Moll", "a minor" → {tonic, minor} or null. */
export function parseKey(str: string | null | undefined): Key | null {
  if (!str) return null;
  const s = str.trim();
  // (no \b at the end: there is none after "F#", which would then be read as F)
  const m = /^([A-Ha-h])(is|es|s|#|b|♯|♭)?\s*-?\s*(m(?!aj)|min|minor|moll|dur|major|maj)?(?![\w#♯♭])/i.exec(s);
  if (!m) return null;
  const letter = m[1], a = m[2] ?? "";
  const german = /^(is|es|s)$/.test(a) || /moll|dur/i.test(m[3] ?? "") || /^[Hh]$/.test(letter);
  let acc = KEY_ACCIDENTALS[a.toLowerCase()]; // (the pattern is case-insensitive)
  let L = letter.toUpperCase();
  if (german && L === "H") L = "B";
  else if (german && L === "B" && acc === 0) acc = -1;
  const q = (m[3] ?? "").toLowerCase();
  const minor = /^(m|min|minor|moll)$/.test(q) || (!q && german && letter === letter.toLowerCase());
  if (!isLetter(L) || acc === undefined) return null; // English "H": not a note
  return { tonic: { letter: L, acc }, minor };
}
const KEY_ACCIDENTALS: Partial<Record<string, number>> = { "": 0, "#": 1, "♯": 1, is: 1, b: -1, "♭": -1, es: -1, s: -1 };

/** The relative major tonic of a key. */
export function majorTonic(key: Key): Note {
  return key.minor ? spell(key.tonic, 3, 3) : key.tonic;
}

/** Accidentals of a key; respells odd keys (e.g. D# major) enharmonically. */
export function keySignature(key: Key): KeySignature {
  const name = noteName(majorTonic(key));
  let f = FIFTHS_OF_MAJOR[name];
  if (f === undefined) f = FIFTHS_OF_MAJOR[noteName(simplify(majorTonic(key), true))] ?? FIFTHS_OF_MAJOR[noteName(simplify(majorTonic(key)))] ?? 0;
  const count = Math.abs(f);
  const order = f >= 0 ? SHARP_ORDER : FLAT_ORDER;
  return {
    count, type: f > 0 ? "#" : f < 0 ? "b" : "",
    notes: order.slice(0, count).map((l): Note => ({ letter: l, acc: f > 0 ? 1 : -1 })),
  };
}

/** How a language names a key: "A major", "A-Dur". */
export interface KeyWords {
  major: (tonic: string) => string;
  minor: (tonic: string) => string;
}
const ENGLISH_KEYS: KeyWords = { major: (t) => `${t} major`, minor: (t) => `${t} minor` };

/** Name of a key in the language of `words`, or with German note names always as "Fis-Dur", "fis-Moll". */
export function keyName(key: Key, german = false, words = ENGLISH_KEYS): string {
  if (!german) return words[key.minor ? "minor" : "major"](prettyNote(key.tonic));
  const n = noteName(key.tonic, true);
  return key.minor ? n.toLowerCase() + "-Moll" : n + "-Dur";
}

/** ChordPro {key} value: "A", "F#m". */
export const keyValue = (key: Key): string => noteName(key.tonic) + (key.minor ? "m" : "");

/** The 12 usual keys of a mode, spelled as in practice (Bb not A#, F# not Gb …). */
export function commonKeys(minor: boolean): Key[] {
  return (minor ? MINOR_KEYS : MAJOR_KEYS).map((tonic) => ({ tonic: strip(tonic), minor }));
}
const notes = (names: string[]): Note[] => names.map(parseNote).filter((n): n is Note & { len: number } => !!n);
// (index = pitch class)
const MAJOR_KEYS = notes(["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]);
const MINOR_KEYS = notes(["C", "C#", "D", "Eb", "E", "F", "F#", "G", "G#", "A", "Bb", "B"]);

/**
 * Guess the key from chord names (in song order). Scores how many chords are
 * diatonic in each key, with bonuses for starting / ending on the tonic.
 * Returns a key or null.
 */
export function detectKey(chordNames: string[]): Key | null {
  // q: chord quality, M major, m minor, d diminished, ? no third
  type Quality = "M" | "m" | "d" | "?";
  interface SongChord { root: number; q: Quality; note: Note }
  const chords = chordNames.map(parseChord).filter((c): c is ParsedChord => !!c).map((c): SongChord => {
    const iv = chordIntervals(c.suffix);
    const third = iv.find((x) => x[0] === 3);
    return { root: pc(c.root), q: !third ? "?" : third[1] === 3 ? (iv.some((x) => x[0] === 5 && x[1] === 6) ? "d" : "m") : "M", note: c.root };
  });
  if (!chords.length) return null;
  const flats = chordNames.join(" ").match(/[A-G]b/g)?.length ?? 0;
  const sharps = chordNames.join(" ").match(/[A-G]#/g)?.length ?? 0;
  let best: { key: Key; score: number } | null = null;
  for (const key of [...commonKeys(false), ...commonKeys(true)]) {
    const t = pc(key.tonic);
    const M = key.minor ? (t + 3) % 12 : t; // relative major
    const dia = ([[M, "M"], [M + 2, "m"], [M + 4, "m"], [M + 5, "M"], [M + 7, "M"], [M + 9, "m"], [M + 11, "d"]] as const)
      .map(([p, q]) => [p % 12, q] as const);
    const fits = (c: SongChord) => dia.some(([p, q]) => p === c.root && (q === c.q || c.q === "?" || (q === "d" && c.q === "m")));
    const harmonicV = (c: SongChord) => key.minor && c.root === (t + 7) % 12 && c.q !== "m"; // V in minor
    const isTonic = (c: SongChord) => c.root === t && (c.q === "?" || c.q === (key.minor ? "m" : "M"));
    let score = chords.reduce((s, c) => s + (fits(c) ? 1 : harmonicV(c) ? 0.5 : -1), 0);
    if (isTonic(chords[0])) score += 3;
    if (isTonic(chords[chords.length - 1])) score += 2;
    score += chords.filter(isTonic).length * 0.5;
    if (!key.minor) score += 0.5; // most songs are in major
    else if (!isTonic(chords[0])) score -= 1.5; // minor songs usually start on the tonic
    if (!best || score > best.score) best = { key, score };
  }
  if (!best) return null; // (there are always candidate keys)
  const k = best.key;
  // spell the tonic the way the song does (F# vs Gb, C#m vs Dbm)
  const used = chords.find((c) => c.root === pc(k.tonic));
  if (used && Math.abs(used.note.acc) <= 1) k.tonic = used.note;
  else if (flats > sharps) k.tonic = simplify(k.tonic, true);
  return k;
}

// ---------------------------------------------------------- transposition

/**
 * Moves notes from key `from` to key `to`: by the interval between the tonics,
 * keeping letter steps so spelling follows the new key (C# in A becomes E in C);
 * odd results fall back to the new key's accidentals.
 */
function noteMover(from: Key, to: Key): (n: Note) => Note {
  const semis = (((pc(to.tonic) - pc(from.tonic)) % 12) + 12) % 12;
  const steps = (LETTERS.indexOf(to.tonic.letter) - LETTERS.indexOf(from.tonic.letter) + 7) % 7;
  const preferFlats = keySignature(to).type === "b";
  return (n) => {
    const letter = LETTERS[(LETTERS.indexOf(n.letter) + steps) % 7];
    let acc = (((pc(n) + semis - NAT[letter]) % 12) + 12) % 12;
    if (acc > 6) acc -= 12;
    return simplify({ letter, acc }, preferFlats);
  };
}

/** Build a transposer of chord names from key `from` to key `to`. */
export function transposer(from: Key, to: Key): (name: string) => string {
  const move = noteMover(from, to);
  const transpose = (name: string): string => {
    const c = parseChord(name);
    if (!c) return name;
    return c.open + noteName(move(c.root)) + replaceInnerChords(c.suffix, transpose) + (c.bass ? "/" + noteName(move(c.bass)) : "") + c.close;
  };
  return transpose;
}

/** Key `semis` semitones away, spelled as a common key of the same mode. */
export function shiftKey(key: Key, semis: number): Key {
  const p = (((pc(key.tonic) + semis) % 12) + 12) % 12;
  return commonKeys(key.minor)[p]; // the common keys are listed by pitch class
}

// ---------------------------------------------------------- chord numbers

/** A piece of a chord shown as a number. `sup` pieces are raised, so that G7 in C reads 5⁷ and not 57. */
export interface NumberPart {
  text: string;
  sup: boolean;
}

// the quality at the start of a suffix, and how number charts write it: 6-⁷, 7°, 5⁺
const NUMBER_QUALITY_RE = /^(?:min|m(?!aj)|dim|aug|[-+°ø])/;
const NUMBER_QUALITIES: Partial<Record<string, string>> = { m: "-", min: "-", dim: "°", aug: "+" };

/**
 * Chords as Nashville numbers: the degree of the root in the major scale. In G: C → 4, Em → 6-,
 * D7/F# → 5⁷/7, and F, outside the scale, → ♭7. Minor keys count from their relative major, as
 * number charts do: in Am, Am → 6-, C → 1, E7 → 3⁷. The function returns null for text that isn't a chord.
 */
export function chordNumbers(key: Key): (name: string) => NumberPart[] | null {
  // moved to C, the letters C D E F G A B are the degrees 1 to 7
  const toC = noteMover({ tonic: majorTonic(key), minor: false }, { tonic: { letter: "C", acc: 0 }, minor: false });
  // Songs don't always spell a root by its degree (B for Cb in Eb, G for F## in G#m), so where charts have
  // a usual name for a pitch, that one is used: ♭3 and ♭7, not ♯2 and ♯6; ♯5 if it is `leading` up to 6, else ♭6.
  const number = (n: Note, leading: boolean): string => {
    const { letter, acc } = toC(n);
    const degree = LETTERS.indexOf(letter) + 1;
    if (pc({ letter, acc }) === 8) return leading ? "♯5" : "♭6";
    if (acc > 0 && (degree === 2 || degree === 6)) return "♭" + String(degree + 1);
    return (acc > 0 ? "♯" : acc < 0 ? "♭" : "") + String(degree);
  };
  const convert = (name: string): NumberPart[] | null => {
    const m = CHORD_NAME_RE.exec(name);
    const root = m && parseNote(m[2]);
    if (!root) return null;
    const suffix = m[3], bass = m[4] ? parseNote(m[4]) : null;
    const parts: NumberPart[] = [];
    const add = (text: string, sup: boolean): void => {
      const last = parts[parts.length - 1];
      if (last?.sup === sup) last.text += text;
      else parts.push({ text, sup });
    };
    const quality = NUMBER_QUALITY_RE.exec(suffix)?.[0] ?? "";
    const diminished = chordIntervals(suffix).some(([degree, semis]) => degree === 5 && semis === 6);
    const symbol = NUMBER_QUALITIES[quality] ?? quality;
    add(m[1] + number(root, diminished && root.acc >= 0), false); // G#dim in C: ♯5°, but Abdim: ♭6°
    if (symbol) add(symbol, symbol === "+");
    // the rest of the suffix is raised, except chords in brackets, A(D), and brackets around the whole chord
    for (const [piece] of suffix.slice(quality.length).matchAll(/\([^()]*\)|[()\s]+|[^()\s]+/g)) {
      const chord = piece.startsWith("(") ? innerChord(piece.slice(1, -1)) : null;
      const inner = chord === null ? null : convert(chord);
      if (inner) {
        add("(", false);
        for (const p of inner) add(p.text, p.sup);
        add(")", false);
      } else add(piece, !/^[()\s]+$/.test(piece));
    }
    if (bass) add("/" + number(bass, (pc(bass) - pc(root) + 12) % 12 === 4) + m[5], false); // E/G# in C: 3/♯5
    return parts;
  };
  return convert;
}
