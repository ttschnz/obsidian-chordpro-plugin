// Pure ChordPro helpers: parse / serialize / import. No DOM access, so this
// module can be tested with node (see test/unit.mjs).

// ------------------------------------------------------------------ types

/** A chord placed in a lyric line, before the character at `pos`. */
export interface Chord {
  pos: number;
  name: string;
}

/** A text line with inline chords; `chords` are sorted by `pos` (stable). */
export interface LyricLine {
  type: "lyric";
  text: string;
  chords: Chord[];
}

/** `{name: value}`; `name` is normalized (lower case, aliases expanded). */
export interface DirectiveLine {
  type: "directive";
  raw: string;
  name: string;
  value: string | null;
}

/** `# ...` */
export interface CommentLine {
  type: "comment";
  raw: string;
}

export interface BlankLine {
  type: "blank";
  raw: string;
}

/** A line inside a tab/grid/... block, kept verbatim. */
export interface RawLine {
  type: "raw";
  raw: string;
}

export type Line = LyricLine | DirectiveLine | CommentLine | BlankLine | RawLine;

/** A parsed song. `serialize(parse(text)) === text` for every text. */
export interface SongDoc {
  lines: Line[];
  trailingNewline: boolean;
}

/** Options of importText(). */
export interface ImportOptions {
  title?: string;
  /** "/" is a line break, "//" a new paragraph */
  splitSlashes?: boolean;
  /** convert German chord names (h, B, fis, ...) to English */
  german?: boolean;
  /** wrap paragraphs in sections (default true) */
  sections?: boolean;
}

type Section = { kind: "verse" | "chorus" | "bridge" } | { kind: "part"; label: string };

// ---------------------------------------------------------------- parsing

const DIRECTIVE_RE = /^\{\s*([^:}\s]+)\s*(?::\s*([\s\S]*?))?\s*\}$/;
const RAW_BLOCKS = new Set(["tab", "grid", "abc", "ly", "svg", "textblock"]);

/** Parse ChordPro source into a document (see the Line types above). */
export function parse(src: string): SongDoc {
  const trailingNewline = /\r?\n$/.test(src);
  const body = trailingNewline ? src.replace(/\r?\n$/, "") : src;
  const rawLines = src === "" ? [] : body.split(/\r?\n/);
  const lines: Line[] = [];
  let rawBlock: string | null = null;
  for (const raw of rawLines) {
    const t = raw.trim();
    if (rawBlock) {
      const d = t.match(DIRECTIVE_RE);
      if (d && normalizeDirective(d[1]) === "end_of_" + rawBlock) {
        rawBlock = null;
        lines.push({ type: "directive", raw, name: normalizeDirective(d[1]), value: d[2] ?? null });
      } else {
        lines.push({ type: "raw", raw });
      }
      continue;
    }
    if (t === "") { lines.push({ type: "blank", raw }); continue; }
    if (t.startsWith("#")) { lines.push({ type: "comment", raw }); continue; }
    const d = t.match(DIRECTIVE_RE);
    if (d) {
      const name = normalizeDirective(d[1]);
      lines.push({ type: "directive", raw, name, value: d[2] ?? null });
      const m = name.match(/^start_of_(\w+)$/);
      if (m && RAW_BLOCKS.has(m[1])) rawBlock = m[1];
      continue;
    }
    lines.push(parseLyric(raw));
  }
  return { lines, trailingNewline };
}

const DIRECTIVE_ALIASES: Partial<Record<string, string>> = {
  t: "title", st: "subtitle", c: "comment", ci: "comment_italic", cb: "comment_box",
  soc: "start_of_chorus", eoc: "end_of_chorus", sov: "start_of_verse", eov: "end_of_verse",
  sob: "start_of_bridge", eob: "end_of_bridge", sot: "start_of_tab", eot: "end_of_tab",
  sog: "start_of_grid", eog: "end_of_grid",
};

export function normalizeDirective(name: string): string {
  const n = name.toLowerCase();
  return DIRECTIVE_ALIASES[n] ?? n;
}

export function parseLyric(raw: string): LyricLine {
  let text = "";
  const chords: Chord[] = [];
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === "[") {
      const close = raw.indexOf("]", i + 1);
      if (close > i) {
        chords.push({ pos: text.length, name: raw.slice(i + 1, close) });
        i = close + 1;
        continue;
      }
    }
    text += ch;
    i++;
  }
  return { type: "lyric", text, chords };
}

// ---------------------------------------------------------- serializing

export function serializeLine(line: Line): string {
  if (line.type !== "lyric") return line.raw;
  const { text, chords } = line;
  let out = "";
  let c = 0;
  const sorted = sortedChords(chords);
  for (let i = 0; i <= text.length; i++) {
    while (c < sorted.length && Math.min(sorted[c].pos, text.length) === i) {
      out += "[" + sorted[c].name + "]";
      c++;
    }
    if (i < text.length) out += text[i];
  }
  return out;
}

export function serialize(doc: SongDoc): string {
  const s = doc.lines.map(serializeLine).join("\n");
  return doc.trailingNewline ? s + "\n" : s;
}

/** Stable sort by position (keeps order of chords sharing a position). */
export function sortedChords(chords: Chord[]): Chord[] {
  return chords.map((c, i) => [c, i] as const).sort((a, b) => a[0].pos - b[0].pos || a[1] - b[1]).map((x) => x[0]);
}

// ------------------------------------------------------- chord editing

/** Insert a chord into a lyric line; returns its index in line.chords. */
export function insertChord(line: LyricLine, pos: number, name: string): number {
  pos = clamp(pos, 0, line.text.length);
  let idx = line.chords.length;
  for (let i = 0; i < line.chords.length; i++) {
    if (line.chords[i].pos > pos) { idx = i; break; }
  }
  line.chords.splice(idx, 0, { pos, name });
  return idx;
}

export function removeChord(line: LyricLine, idx: number): Chord {
  return line.chords.splice(idx, 1)[0];
}

/** Move chord idx of `from` to `pos` in `to` (may be the same line). Returns new index. */
export function moveChord(from: LyricLine, idx: number, to: LyricLine, pos: number): number {
  const c = removeChord(from, idx);
  return insertChord(to, pos, c.name);
}

/**
 * The line with its lyrics changed to `text`. Every chord stays with its letter; the chord of a
 * deleted letter stays between the letters around it. `[chords]` typed into the text become chords.
 */
export function editLyrics(line: LyricLine, text: string): LyricLine {
  const old = line.text;
  const kept = keptLetters(old, text);
  const chords = line.chords.map((c) => {
    const pos = Math.min(c.pos, old.length);
    if (kept[pos] >= 0) return { pos: kept[pos], name: c.name };
    let before = pos - 1, after = pos + 1;
    while (before >= 0 && kept[before] < 0) before--;
    while (after < old.length && kept[after] < 0) after++;
    const from = before < 0 ? 0 : kept[before] + 1;
    return { pos: Math.min(from + pos - before - 1, after < old.length ? kept[after] : text.length), name: c.name };
  });
  return parseLyric(serializeLine({ type: "lyric", text, chords }));
}

/** For every letter of `a` its index in `b`, or -1 if it is gone (by their longest common subsequence, ignoring case). */
function keptLetters(a: string, b: string): number[] {
  const lower = (s: string) => Array.from({ length: s.length }, (_, i) => s[i].toLowerCase());
  const la = lower(a), lb = lower(b);
  const kept = new Array<number>(a.length).fill(-1);
  let start = 0, endA = a.length, endB = b.length;
  while (start < endA && start < endB && la[start] === lb[start]) { kept[start] = start; start++; }
  while (endA > start && endB > start && la[endA - 1] === lb[endB - 1]) kept[--endA] = --endB;
  // len[i][j]: the most letters a[i…] and b[j…] have in common, in order
  const len = Array.from({ length: endA - start + 1 }, () => new Array<number>(endB - start + 1).fill(0));
  for (let i = endA - start - 1; i >= 0; i--) {
    for (let j = endB - start - 1; j >= 0; j--) {
      len[i][j] = la[start + i] === lb[start + j] ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1]);
    }
  }
  for (let i = 0, j = 0; i < endA - start && j < endB - start;) {
    if (la[start + i] === lb[start + j]) { kept[start + i] = start + j; i++; j++; }
    else if (len[i + 1][j] >= len[i][j + 1]) i++;
    else j++;
  }
  return kept;
}

/** Start of the next / previous word relative to pos. */
export function wordJump(text: string, pos: number, dir: number): number {
  if (dir > 0) {
    let i = pos;
    while (i < text.length && !/\s/.test(text[i])) i++;
    while (i < text.length && /\s/.test(text[i])) i++;
    return i;
  }
  let i = pos;
  while (i > 0 && /\s/.test(text[i - 1])) i--;
  if (i === pos) { // already at a word start: go to start of previous word
    i--;
    while (i > 0 && /\s/.test(text[i - 1])) i--;
  }
  while (i > 0 && !/\s/.test(text[i - 1])) i--;
  return Math.max(0, i);
}

function clamp(v: number, lo: number, hi: number): number { return Math.max(lo, Math.min(hi, v)); }

// ------------------------------------------------------- chord names

const ROOT = "[A-H](?:#|b|is|es|s)?";
const SUFFIX = "(?:m(?!aj)|min|-)?(?:maj|M|dim|aug|sus|add|\\+|°|ø)?[0-9]*(?:(?:sus|add|maj|b|#|\\+|-)?[0-9]+)*(?:sus)?";
const CHORD_RE = new RegExp(`^\\(?(?:${ROOT})${SUFFIX}(?:\\/${ROOT})?\\)?$`, "i");

/** True for a ChordPro annotation (`[*text]`): text printed in chord style, not a chord. */
export function isAnnotation(name: string): boolean {
  return name.startsWith("*");
}

/** True if the token looks like a chord name (English or German notation). */
export function isChordName(tok: string): boolean {
  if (!tok) return false;
  if (isAnnotation(tok)) return true;
  return CHORD_RE.test(tok);
}

const FILLER_RE = /^(\|+|:?\|\|?:?|-+|\.+|%|\(?x\d+\)?|\d+x|\/)$/i;

/** True if a text line consists only of chord names (chords-over-lyrics format). */
export function isChordLine(line: string): boolean {
  const toks = line.trim().split(/\s+/).filter(Boolean);
  if (!toks.length) return false;
  let chords = 0;
  for (const t of toks) {
    if (isChordName(t)) chords++;
    else if (!FILLER_RE.test(t)) return false;
  }
  return chords > 0;
}

/**
 * Convert a German/Swiss chord name to English:
 * h→Bm, H→B, B→Bb, fis→F#m, Cis→C#, Es→Eb, As→Ab, e/cis→Em/C#.
 * English accidentals keep their meaning: Bb→Bb, f#→F#m. Annotations stay as they are.
 */
export function germanToEnglish(name: string): string {
  if (isAnnotation(name)) return name;
  // chords in brackets after the chord, A(H) or E(H/Dis), are converted on their own
  const inner: string[] = [];
  const outer = name.replace(/\(([^()]*)\)/g, (all, s: string, at: number) => {
    if (at === 0) return all;
    inner.push(convertGermanInner(s));
    return "()";
  });
  return outer.split("/").map((p, i) => convertGermanPart(p, i > 0)).join("/").replace(/\(\)/g, () => `(${inner.shift() ?? ""})`);
}

/** Lower case is only a way of writing here, as in F(gsus), not a minor chord. (b5) and the like stay. */
function convertGermanInner(s: string): string {
  if (/^b+\d/.test(s)) return s;
  const lower = /^[a-h]/.test(s);
  const name = lower ? s.replace(/(^|\/)[a-h]/g, (l) => l.toUpperCase()) : s;
  if (!isChordName(name)) return s;
  const out = germanToEnglish(name);
  return lower ? out.replace(/(^|\/)[A-G]/g, (l) => l.toLowerCase()) : out;
}

function convertGermanPart(p: string, isBass: boolean): string {
  const m = p.match(/^(\(?)([A-Ha-h])(is|es|s|#|b)?(.*)$/);
  if (!m) return p;
  const paren = m[1], letter = m[2];
  let acc: string | undefined = m[3], rest = m[4];
  if (acc === "s" && rest.startsWith("us")) { rest = "s" + rest; acc = undefined; } // Asus4
  if (acc === "es" && letter.toUpperCase() === "E") { /* "Ees" not a thing; keep */ }
  const minor = !isBass && letter === letter.toLowerCase();
  const L = letter.toUpperCase();
  let note: string;
  const sharp = acc === "is" || acc === "#";
  if (L === "H") note = sharp ? "B#" : acc ? "Bb" : "B";
  else if (L === "B") note = acc === "#" ? "B#" : acc === "is" ? "B" : "Bb";
  else note = L + (sharp ? "#" : acc ? "b" : "");
  const hasMinor = /^(m(?!aj)|min)/.test(rest);
  return paren + note + (minor && !hasMinor ? "m" : "") + rest;
}

// ------------------------------------------------------------- import

const SECTION_HEAD_RE = /^\s*[[(]?\s*(verse|vers|strophe|chorus|refrain|ref\.?|bridge|pre-?chorus|intro|outro|interlude|zwischenspiel|instrumental|tag|ending|schluss)\s*(\d*)\s*[\])]?\s*:?\s*$/i;

function sectionFor(word: string): Section {
  const w = word.toLowerCase().replace(/\.$/, "");
  if (["verse", "vers", "strophe"].includes(w)) return { kind: "verse" };
  if (["chorus", "refrain", "ref"].includes(w)) return { kind: "chorus" };
  if (w === "bridge") return { kind: "bridge" };
  const names: Partial<Record<string, string>> = { intro: "Intro", outro: "Outro", interlude: "Interlude", zwischenspiel: "Zwischenspiel",
    instrumental: "Instrumental", tag: "Tag", ending: "Ending", schluss: "Schluss",
    prechorus: "Pre-Chorus", "pre-chorus": "Pre-Chorus" };
  return { kind: "part", label: names[w] ?? word };
}

/** Replace "//" by a blank line and "/" by a line break, outside [chords]. */
export function splitSlashes(text: string): string {
  return text.split(/(\[[^\]\n]*\])/).map((part, i) => {
    if (i % 2 === 1) return part;
    return part.replace(/\s*\/\/\s*/g, "\n\n").replace(/\s*\/\s*/g, "\n");
  }).join("");
}

/** Merge "chords above lyrics" lines into inline ChordPro chords. */
export function mergeChordLines(lines: string[], convert: (name: string) => string = (n) => n): string[] {
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!isChordLine(l)) { out.push(l); continue; }
    const toks = [...l.matchAll(/\S+/g)].filter((m) => isChordName(m[0]))
      .map((m) => ({ col: m.index, name: convert(m[0].replace(/^\((.*)\)$/, "$1")) }));
    const next = lines[i + 1];
    if (next !== undefined && next.trim() !== "" && !isChordLine(next) && !/^\s*[{#]/.test(next)
        && !SECTION_HEAD_RE.test(next)) {
      const line: LyricLine = { type: "lyric", text: next.replace(/\s+$/, ""), chords: [] };
      for (const t of toks) insertChord(line, t.col, t.name);
      out.push(serializeLine(line));
      i++;
    } else {
      out.push(toks.map((t) => `[${t.name}]`).join(" "));
    }
  }
  return out;
}

/**
 * Turn pasted text into a ChordPro song.
 *  - text that already contains {directives} is kept as is (title added if missing)
 *  - chords-over-lyrics lines are merged into inline chords
 *  - paragraphs (blank-line separated) become verse sections, headings like
 *    "Chorus:" / "Refrain" / "[Bridge]" pick the section type
 */
export function importText(text: string, opts: ImportOptions = {}): string {
  const convert = opts.german ? germanToEnglish : (n: string) => n;
  text = text.replace(/\r\n?/g, "\n").replace(/\t/g, "    ");
  const title = (opts.title || "").trim();
  if (/^\s*\{[^}]*\}\s*$/m.test(text)) {
    let src = text.trim() + "\n";
    if (opts.german) src = src.replace(/\[([^\]*][^\]]*)\]/g, (_: string, n: string) => `[${convert(n)}]`);
    if (title && !/^\s*\{\s*(title|t)\s*:/m.test(src)) src = `{title: ${title}}\n` + src;
    return src;
  }
  if (opts.splitSlashes) text = splitSlashes(text);
  let lines = text.split("\n").map((l) => l.replace(/\s+$/, ""));
  lines = mergeChordLines(lines, convert);
  if (opts.german) lines = lines.map((l) => l.replace(/\[([^\]*][^\]]*)\]/g, (m: string, n: string) => (isChordName(n) ? `[${convert(n)}]` : m)));

  // group into paragraphs
  interface Block { sec: Section | null; lines: string[] }
  const blocks: Block[] = [];
  let cur: Block | null = null;
  for (const l of lines) {
    const head = l.match(SECTION_HEAD_RE);
    if (head) { cur = { sec: sectionFor(head[1]), lines: [] }; blocks.push(cur); continue; }
    if (l.trim() === "") { if (cur && cur.lines.length) cur = null; continue; }
    if (!cur) { cur = { sec: null, lines: [] }; blocks.push(cur); }
    cur.lines.push(l.trim() === "" ? "" : l.replace(/^\s+/, (s) => (/\[/.test(l) ? s : "")));
  }

  const out: string[] = [];
  if (title) out.push(`{title: ${title}}`);
  const useSections = opts.sections !== false;
  let first = true;
  for (const b of blocks) {
    if (!b.lines.length && !b.sec) continue;
    const sec: Section = b.sec ?? { kind: "verse" };
    if (!first) out.push("");
    first = false;
    if (!useSections) { out.push(...b.lines); continue; }
    if (sec.kind === "part") out.push(`{start_of_part: ${sec.label}}`);
    else out.push(`{start_of_${sec.kind}}`);
    out.push(...b.lines);
    out.push(`{end_of_${sec.kind === "part" ? "part" : sec.kind}}`);
  }
  return out.join("\n") + "\n";
}

// --------------------------------------------------------------- misc

/** Chord names used in a document, most frequent first. */
export function chordPalette(doc: SongDoc): string[] {
  const counts = new Map<string, number>();
  for (const l of doc.lines) if (l.type === "lyric") for (const c of l.chords) counts.set(c.name, (counts.get(c.name) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0]);
}

export function titleOf(doc: SongDoc): string {
  const t = doc.lines.find((l): l is DirectiveLine => l.type === "directive" && l.name === "title");
  return t ? (t.value ?? "").trim() : "";
}

/** Filesystem-friendly file name from a title (`untitled`: the name if there is none). */
export function fileNameFor(title: string, number?: number | null, untitled = "New song"): string {
  const clean = title.replace(/[/\\:*?"<>|,;!]/g, "").replace(/\s+/g, " ").trim() || untitled;
  return (number != null ? String(number).padStart(2, "0") + "_" : "") + clean + ".cho";
}
