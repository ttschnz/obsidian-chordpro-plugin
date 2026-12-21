// Song text search, without Obsidian: lyrics without chords, title and other directive values,
// ignoring case, accents (über = uber) and syllable hyphens (ge-sche-hen = geschehen).
import * as cp from "./chordpro.ts";

/** Lower case, accents dropped, hyphens inside words removed, anything else but letters and digits a single space. */
export function normalize(s: string): string {
  return s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/(\p{L})\s*-\s*(?=\p{L})/gu, "$1")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

interface IndexLine { li: number; text: string; norm: string }
export interface SongEntry {
  path: string;
  title: string;
  /** artist and the like, shown under the title */
  info: string;
  titleNorm: string;
  lines: IndexLine[];
  /** title, directive values and lyrics, normalized and joined */
  all: string;
}
export interface SongHit { entry: SongEntry; line: IndexLine | null; score: number }

const SHOWN = ["subtitle", "artist", "composer", "lyricist", "album", "copyright"];

/** The searchable text of one song. */
export function indexSong(path: string, text: string): SongEntry {
  const doc = cp.parse(text);
  const lines: IndexLine[] = [];
  const info: string[] = [];
  doc.lines.forEach((line, li) => {
    let t = "";
    if (line.type === "lyric") t = line.text;
    else if (line.type === "directive" && line.value && !/^(start|end)_of_|^(title|key|tempo|time|capo|ccli|duration)$/.test(line.name)) {
      t = line.value;
      if (SHOWN.includes(line.name) && info.length < 2) info.push(line.value);
    }
    const norm = normalize(t);
    if (norm) lines.push({ li, text: t.replace(/\s+/g, " ").trim(), norm });
  });
  const title = cp.titleOf(doc) || (path.split("/").pop() ?? path).replace(/\.[^.]+$/, "");
  const titleNorm = normalize(title);
  return { path, title, info: info.join(" · "), titleNorm, lines, all: [titleNorm, ...lines.map((l) => l.norm)].join(" ") };
}

/** Songs matching `query`, best first: title, a phrase in one line, a phrase across lines, all words. */
export function searchSongs(entries: Iterable<SongEntry>, query: string, limit = 100): SongHit[] {
  const q = normalize(query);
  if (!q) return [];
  const words = q.split(" ");
  const hits: SongHit[] = [];
  for (const entry of entries) {
    const phraseLine = entry.lines.find((l) => l.norm.includes(q)) ?? null;
    let hit: SongHit | null = null;
    if (entry.titleNorm.includes(q)) hit = { entry, line: phraseLine, score: 4 };
    else if (phraseLine) hit = { entry, line: phraseLine, score: 3 };
    else if (entry.all.includes(q)) hit = { entry, line: entry.lines.find((l) => l.norm.includes(words[0])) ?? null, score: 2 };
    else if (words.every((w) => entry.all.includes(w))) {
      // the line with the most of the words
      let best: IndexLine | null = null, n = 0;
      for (const l of entry.lines) {
        const c = words.filter((w) => l.norm.includes(w)).length;
        if (c > n) { best = l; n = c; }
      }
      hit = { entry, line: best, score: 1 };
    }
    if (hit) hits.push(hit);
  }
  hits.sort((a, b) => b.score - a.score || a.entry.title.localeCompare(b.entry.title));
  return hits.slice(0, limit);
}
