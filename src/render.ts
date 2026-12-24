// Renders a parsed ChordPro document into DOM. Used by both the interactive
// edit mode and the read-only view mode.
import * as cp from "./chordpro.ts";
import * as th from "./theory.ts";
import { splitMeta, isTags, isUrl } from "./meta.ts";
import { ui } from "./i18n/index.ts";

/** A chord in a document: line index and index in that line's chords. */
export interface ChordRef {
  li: number;
  ci: number;
}

export interface RenderOptions {
  /** edit mode: chords and letters carry data attributes */
  interactive: boolean;
  /** selected chord */
  sel?: ChordRef | null;
  /** display transform (view-mode transposition) */
  chordName?: ((name: string) => string) | null;
  /** chords as numbers, from the name in the document; null: not a chord, shown by its name */
  chordNumber?: ((name: string) => th.NumberPart[] | null) | null;
  /** show chord tones */
  tones?: boolean;
  /** German note names, for chords and their tones */
  german?: boolean;
  /** show {artist}, {composer} … lines (default true) */
  showMeta?: boolean;
}

const META = ["subtitle", "artist", "author", "composer", "lyricist", "key", "capo", "tempo", "time",
  "copyright", "album", "year", "duration"];

/** Label of a section without one of its own; other environments show their name. */
function sectionName(kind: string): string {
  const names: Partial<Record<string, string>> = ui.sections;
  return names[kind] ?? kind;
}

/** Label of a metadata line. */
function metaLabel(name: string): string {
  const labels: Partial<Record<string, string>> = ui.meta;
  return labels[name.toLowerCase()] ?? name[0].toUpperCase() + name.slice(1);
}

function el<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement | null, tag: K, cls?: string | null, text?: string | null): HTMLElementTagNameMap[K] {
  const o: DomElementInfo = {};
  if (cls) o.cls = cls;
  if (text != null) o.text = text;
  return parent ? parent.createEl(tag, o) : createEl(tag, o);
}

/** Notes of a chord as a small element (bass of slash chords marked), or null. */
export function tonesEl(name: string, german?: boolean): HTMLElement | null {
  const t = th.chordTones(name);
  if (!t) return null;
  const span = el(null, "span", "cp-tones", t.tones.map((n) => th.prettyNote(n, german)).join(" "));
  if (t.bass) {
    span.append(" ");
    const b = el(span, "span", "cp-bass", "/" + th.prettyNote(t.bass, german));
    b.title = t.bassInChord ? ui.chord.bassInChord : ui.chord.bassNotInChord;
  }
  return span;
}

/**
 * Fill `parent` with chord `name` of the document as the song shows it: by its name, transposed and in German
 * if `opts` say so, or as a number, with the raised parts (the 7 of 5⁷) as superscript.
 */
export function renderChord(parent: HTMLElement, name: string, opts: RenderOptions): void {
  const number = opts.chordNumber?.(name);
  if (!number) {
    const shown = opts.chordName?.(name) ?? name;
    parent.append(opts.german ? th.germanChord(shown) : shown);
    return;
  }
  for (const p of number) {
    if (p.sup) el(parent, "sup", null, p.text);
    else parent.append(p.text);
  }
}

/** Render `doc` into `root`. */
export function renderSong(root: HTMLElement, doc: cp.SongDoc, opts: RenderOptions): void {
  root.replaceChildren();
  let box = root;
  let verseNo = 0;
  let inBody = false; // after the first section or lyric line; comments before it belong to the header
  doc.lines.forEach((line, li) => {
    if (line.type === "lyric") { inBody = true; box.append(renderLyric(line, li, opts)); return; }
    if (line.type === "blank") { if (box !== root) el(box, "div", "cp-blank"); return; }
    if (line.type === "raw") { el(box, "div", "cp-raw", line.raw); return; }
    if (line.type === "comment") { if (opts.interactive) el(box, "div", "cp-directive", line.raw.trim()); return; }
    const { name, value } = line;
    if (name === "title") { el(box, "div", "cp-title", value ?? ""); return; }
    if (name === "subtitle") { el(box, "div", "cp-subtitle", value ?? ""); return; }
    if (name === "meta") {
      // {meta: name value}: shown like the other meta lines; a URL as a link; tags only in source mode
      const kv = splitMeta(value);
      if (kv && !isTags(kv[0]) && opts.showMeta !== false) {
        const label = metaLabel(kv[0]);
        if (isUrl(kv[1])) el(box, "a", "cp-meta cp-meta-link external-link", label).setAttrs({ href: kv[1], target: "_blank", rel: "noopener", title: kv[1] });
        else el(box, "div", "cp-meta", `${label}: ${kv[1]}`);
      }
      return;
    }
    if (isTags(name)) return;
    if (META.includes(name)) {
      if (opts.showMeta !== false && name !== "key") el(box, "div", "cp-meta", `${metaLabel(name)}: ${value ?? ""}`);
      return;
    }
    if (/^comment/.test(name) || name === "highlight") { el(box, "div", inBody ? "cp-comment" : "cp-meta", value ?? ""); return; }
    const m = name.match(/^start_of_(\w+)$/);
    if (m) {
      inBody = true;
      const sec = el(root, "div", "cp-section cp-" + m[1]);
      let label = value || sectionName(m[1]);
      if (m[1] === "verse" && !value) label += " " + ++verseNo;
      el(sec, "div", "cp-section-label", label);
      box = sec;
      return;
    }
    if (/^end_of_/.test(name)) { box = root; return; }
    if (opts.interactive) el(box, "div", "cp-directive", line.raw.trim());
  });
}

/** Render lyric line `li`. */
export function renderLyric(line: cp.LyricLine, li: number, opts: RenderOptions): HTMLElement {
  const div = el(null, "div", "cp-line");
  div.dataset.li = String(li);
  const { text: t, chords } = line;
  if (!t.trim()) div.classList.add("cp-chord-only");
  if (!chords.length) div.classList.add("cp-no-chords");
  // boxes start at chord positions and word starts, so long lines wrap between words
  const starts = new Set([0, t.length]);
  chords.forEach((c) => starts.add(Math.min(c.pos, t.length)));
  for (let i = 1; i < t.length; i++) if (/\s/.test(t[i - 1]) && !/\s/.test(t[i])) starts.add(i);
  const sorted = [...starts].sort((a, b) => a - b);
  let word: HTMLElement | null = null; // boxes of one word stay together, so lines only wrap between words
  sorted.forEach((s, k) => {
    const end = k + 1 < sorted.length ? sorted[k + 1] : t.length;
    if (!opts.interactive && s === t.length && !chords.some((c) => Math.min(c.pos, t.length) === s)) return;
    if (!word || s === 0 || /\s/.test(t[s - 1]) || s === t.length) word = el(div, "span", "cp-word");
    const box = el(word, "span", "cp-box");
    const crow = el(box, "span", "cp-chordrow");
    chords.forEach((c, ci) => {
      if (Math.min(c.pos, t.length) !== s) return;
      const ch = el(crow, "span", "cp-chord");
      if (cp.isAnnotation(c.name)) {
        // printed without the asterisk, never transposed, no chord tones
        ch.classList.add("cp-annotation");
        el(ch, "b", null, c.name.slice(1));
      } else {
        renderChord(el(ch, "b"), c.name, opts);
        if (opts.tones) { const te = tonesEl(opts.chordName?.(c.name) ?? c.name, opts.german); if (te) ch.append(te); }
      }
      if (opts.interactive) {
        ch.dataset.li = String(li);
        ch.dataset.ci = String(ci);
        if (!cp.isChordName(c.name)) { ch.classList.add("cp-bad"); ch.title = ui.chord.notAChord; }
        if (opts.sel && opts.sel.li === li && opts.sel.ci === ci) ch.classList.add("is-selected");
      }
    });
    const trow = el(box, "span", "cp-textrow");
    if (opts.interactive) {
      for (let i = s; i < end; i++) el(trow, "span", "cp-ch", t[i]).dataset.pos = String(i);
      if (s === t.length) {
        const e = el(trow, "span", "cp-ch cp-end", " ");
        e.dataset.pos = String(t.length);
      }
    } else {
      trow.textContent = t.slice(s, end);
    }
  });
  return div;
}
