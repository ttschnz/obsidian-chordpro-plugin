// Song properties from ChordPro metadata, shaped like the frontmatter of a note.
// No Obsidian imports, so the unit tests run it directly.
//
// Sources, all standard ChordPro:
//   {title: …} {artist: …} {album: …} {key: …} {tempo: …} …   metadata directives
//   {meta: spotify https://…}  {meta: tags opener, fast}       any other property
import type { SongDoc } from "./chordpro.ts";

/** A property value: text, a number, or several of them. */
export type PropertyValue = string | number | (string | number)[];
export type SongProperties = Record<string, PropertyValue>;

/** ChordPro metadata directives, plus `ccli` (common on CCLI song sheets). */
export const META_DIRECTIVES: readonly string[] = ["title", "sorttitle", "subtitle", "artist", "composer", "lyricist",
  "arranger", "author", "copyright", "album", "year", "key", "time", "tempo", "duration", "capo", "ccli"];

const NUMERIC = new Set(["year", "tempo", "capo"]);
const TAGS = new Set(["tag", "tags"]);

/** `{meta: name value}` → [name, value] (name in lower case), or null. */
export function splitMeta(value: string | null): [string, string] | null {
  const m = (value ?? "").trim().match(/^(\S+)\s*([\s\S]*)$/);
  return m ? [m[1].toLowerCase(), m[2].trim()] : null;
}

/** Is this metadata name one for tags (`tag` or `tags`)? */
export function isTags(name: string): boolean { return TAGS.has(name.toLowerCase()); }

export function isUrl(s: string): boolean { return /^https?:\/\/\S+$/i.test(s); }

/**
 * The properties of a song. A property given several times becomes a list; year, tempo and capo
 * become numbers when they are plain numbers; `tags` (from `tag` or `tags`) is always a list,
 * split at commas and spaces, without `#`.
 */
export function songProperties(doc: SongDoc): SongProperties {
  const props: SongProperties = {};
  const add = (name: string, text: string): void => {
    if (!text) return;
    if (isTags(name)) {
      const tags = text.split(/[,\s]+/).map((t) => t.replace(/^#/, "")).filter(Boolean);
      const old = props.tags;
      props.tags = [...(Array.isArray(old) ? old : []), ...tags];
      return;
    }
    const value = NUMERIC.has(name) && /^\d+(\.\d+)?$/.test(text) ? Number(text) : text;
    const old = props[name];
    if (old === undefined) props[name] = value;
    else if (Array.isArray(old)) old.push(value);
    else props[name] = [old, value];
  };
  for (const l of doc.lines) {
    if (l.type !== "directive") continue;
    if (META_DIRECTIVES.includes(l.name)) add(l.name, (l.value ?? "").trim());
    else if (l.name === "meta") { const kv = splitMeta(l.value); if (kv) add(kv[0], kv[1]); }
  }
  return props;
}

export function sameProperties(a: SongProperties | undefined, b: SongProperties): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
