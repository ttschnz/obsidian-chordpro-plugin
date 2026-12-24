// The plugin's text in Obsidian's language. To add a language, copy de.ts to <code>.ts (Obsidian's
// language code, such as "fr" or "pt-BR"), translate it, and add it to LANGUAGES below. A translation
// may be typed `Translation` instead of `Strings` and leave text out: that text stays English.
//
// Use `ui.group.text` when showing text, not when a module loads: the language is set in onload().
import { en } from "./en.ts";
import type { Strings } from "./en.ts";
import { de } from "./de.ts";

export type { Strings };
/** The text of a language; what is missing is shown in English. */
export type Translation = { [G in keyof Strings]?: Partial<Strings[G]> };

/** The translations, by Obsidian's language code. */
export const LANGUAGES: Partial<Record<string, Translation>> = { en, de };

/** The text of the current language. */
export let ui: Strings = en;

/**
 * Use the translation for Obsidian's language `code`. A regional variant falls back to its language
 * (de-CH → de), and a language without a translation to English.
 */
export function setLanguage(code: string): void {
  const codes = Object.keys(LANGUAGES);
  const find = (c: string) => codes.find((k) => k.toLowerCase() === c.toLowerCase());
  const lang = find(code) ?? find(code.split(/[-_]/)[0]) ?? "en";
  ui = complete(LANGUAGES[lang] ?? {});
}

/** A translation with its gaps filled in English. */
function complete(t: Translation): Strings {
  const group = <G extends keyof Strings>(g: G): Strings[G] => ({ ...en[g], ...t[g] });
  return {
    commands: group("commands"), menu: group("menu"), settings: group("settings"), view: group("view"), key: group("key"),
    chord: group("chord"), sections: group("sections"), meta: group("meta"), newSong: group("newSong"), dialog: group("dialog"),
    search: group("search"), properties: group("properties"), pdf: group("pdf"),
  };
}
