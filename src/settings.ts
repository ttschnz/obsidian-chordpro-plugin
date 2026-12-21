// Plugin settings: their type, defaults, and checking what loadData() returns.
import { isRecord } from "./util.ts";

/** The modes of a song view: reading view, chord editing, ChordPro source. */
export const SONG_MODES = ["view", "edit", "source"] as const;
export type SongMode = (typeof SONG_MODES)[number];

export const CLEFS = ["treble", "bass"] as const;
export type Clef = (typeof CLEFS)[number];

/** PDF engines: auto (native on desktop if the chordpro program works, else wasm), native, wasm. */
export const PDF_ENGINE_IDS = ["auto", "native", "wasm"] as const;
export type PdfEngine = (typeof PDF_ENGINE_IDS)[number];

/** Saved in data.json; the keys and defaults must stay compatible. */
export interface ChordProSettings {
  /** mode a song opens in */
  defaultMode: SongMode;
  /** default folder for new songs */
  songsFolder: string;
  /** multi-column layout to use the full width */
  columns: boolean;
  /** show chord tones */
  tones: boolean;
  /** German note names for tones and keys */
  german: boolean;
  /** convert German chord names when typing chords */
  germanInput: boolean;
  /** key signature staff */
  clef: Clef;
  viewFontSize: number;
  editFontSize: number;
  /** path -> semitones, display-only transposition in reading view */
  viewTranspose: Record<string, number>;
  /** desktop PDF export */
  chordproPath: string;
  /** vault path of a ChordPro config (JSON); empty: ChordPro defaults */
  configPath: string;
  pdfFolder: string;
  openPdf: boolean;
  pdfEngine: PdfEngine;
}

export type SettingKey = keyof ChordProSettings;

export const DEFAULT_SETTINGS: Readonly<ChordProSettings> = {
  defaultMode: "view",
  songsFolder: "songs",
  columns: true,
  tones: false,
  german: false,
  germanInput: false,
  clef: "treble",
  viewFontSize: 20,
  editFontSize: 18,
  viewTranspose: {},
  chordproPath: "chordpro",
  configPath: "",
  pdfFolder: "pdf",
  openPdf: true,
  pdfEngine: "auto",
};

const isString = (v: unknown): v is string => typeof v === "string";
const isBoolean = (v: unknown): v is boolean => typeof v === "boolean";
const isNumber = (v: unknown): v is number => typeof v === "number";
const oneOf = <T extends string>(values: readonly T[]) => (v: unknown): v is T => values.some((x) => x === v);
const isTranspositions = (v: unknown): v is Record<string, number> => isRecord(v) && Object.values(v).every(isNumber);

/** A check of the value for each setting. */
const VALID: { [K in SettingKey]: (v: unknown) => v is ChordProSettings[K] } = {
  defaultMode: oneOf(SONG_MODES),
  songsFolder: isString,
  columns: isBoolean,
  tones: isBoolean,
  german: isBoolean,
  germanInput: isBoolean,
  clef: oneOf(CLEFS),
  viewFontSize: isNumber,
  editFontSize: isNumber,
  viewTranspose: isTranspositions,
  chordproPath: isString,
  configPath: isString,
  pdfFolder: isString,
  openPdf: isBoolean,
  pdfEngine: oneOf(PDF_ENGINE_IDS),
};

export function isSettingKey(key: string): key is SettingKey {
  return Object.prototype.hasOwnProperty.call(VALID, key);
}

/** Set `key` to `value` if that is a valid value for it. Returns whether it was set. */
export function setSetting<K extends SettingKey>(settings: ChordProSettings, key: K, value: unknown): boolean {
  const valid: (v: unknown) => v is ChordProSettings[K] = VALID[key];
  if (!valid(value)) return false;
  settings[key] = value;
  return true;
}

/**
 * Settings from what loadData() returned: the defaults, overridden by every saved value of the
 * right type. Keys this version doesn't know are kept, so they are saved back unchanged.
 */
export function loadSettings(data: unknown): ChordProSettings {
  const saved = isRecord(data) ? data : {};
  const settings: ChordProSettings = { ...DEFAULT_SETTINGS, viewTranspose: {} };
  for (const key of Object.keys(VALID)) if (isSettingKey(key) && key in saved) setSetting(settings, key, saved[key]);
  // per song: keep the valid entries
  const vt = saved.viewTranspose;
  if (isRecord(vt)) settings.viewTranspose = Object.fromEntries(Object.entries(vt).filter((e): e is [string, number] => isNumber(e[1])));
  return Object.assign({}, saved, settings);
}
