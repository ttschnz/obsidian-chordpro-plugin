// Song metadata as properties, so that Bases can list, filter, sort and group songs.
//
// Obsidian reads properties only from the YAML frontmatter of Markdown notes and has no API to
// add them for other file types. Bases asks metadataCache.getFileCache(file).frontmatter for the
// note.* values of every file, songs included. Answering that call for songs with their ChordPro
// metadata (songProperties() in meta.ts) gives Bases note.artist, note.key, note.spotify, …
// while the files stay plain ChordPro.
//
// - A song is read the first time something asks for its properties (an open base), not at
//   startup. Once it is read, "changed" tells listeners (open bases) to look again. Songs that
//   were read are reread when they change.
// - Bases tables leave note.* cells of files that aren't Markdown empty (filters, sorting,
//   grouping and formulas still see the values), so a base shows them as formulas:
//   `formula.artist: note.artist`.
// - fileManager.processFrontMatter() would write a YAML block into the song: it is refused for
//   songs.
import { Notice, TFile } from "obsidian";
import type { CachedMetadata, FileManager, MetadataCache, TAbstractFile } from "obsidian";
import * as cp from "./chordpro.ts";
import { songProperties, sameProperties } from "./meta.ts";
import type ChordProPlugin from "./main.ts";

type ProcessFrontMatter = FileManager["processFrontMatter"];

export class SongPropertyCache {
  private readonly plugin: ChordProPlugin;
  /** path → metadata of the songs read so far */
  private readonly cache = new Map<string, CachedMetadata>();
  private readonly loading = new Set<string>();
  private unloaded = false;

  constructor(plugin: ChordProPlugin) { this.plugin = plugin; }

  private get active(): boolean { return this.plugin.settings.properties && !this.unloaded; }

  /** Answer getFileCache() for songs and refuse frontmatter writes to them, until the plugin unloads. */
  install(): void {
    const { app } = this.plugin;
    const mc = app.metadataCache, fm = app.fileManager;
    // eslint-disable-next-line @typescript-eslint/unbound-method -- kept unbound: the wrappers call them with their own `this`, and unloading puts them back as they were
    const origCache = mc.getFileCache, origProcess = fm.processFrontMatter;
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- the wrappers need their own `this`
    const self = this;
    const getFileCache = function (this: MetadataCache, file: TFile): CachedMetadata | null {
      return self.get(file) ?? origCache.call(this, file);
    };
    const processFrontMatter: ProcessFrontMatter = function (this: FileManager, file, fn, options) {
      if (!self.unloaded && self.plugin.isSong(file)) {
        new Notice("Song properties are ChordPro lines: edit {artist: …} or {meta: name value} in the song.");
        return Promise.resolve();
      }
      return origProcess.call(this, file, fn, options);
    };
    mc.getFileCache = getFileCache;
    fm.processFrontMatter = processFrontMatter;
    this.plugin.register(() => {
      // if another plugin wrapped them after us, ours stay in place as pass-throughs
      this.unloaded = true;
      if (mc.getFileCache === getFileCache) mc.getFileCache = origCache;
      if (fm.processFrontMatter === processFrontMatter) fm.processFrontMatter = origProcess;
      this.announce();
    });

    const { vault } = app;
    this.plugin.registerEvent(vault.on("modify", (f) => { if (f instanceof TFile && this.cache.has(f.path)) void this.load(f); }));
    this.plugin.registerEvent(vault.on("delete", (f) => { this.cache.delete(f.path); }));
    this.plugin.registerEvent(vault.on("rename", (f: TAbstractFile, old: string) => {
      if (this.cache.delete(old) && f instanceof TFile) void this.load(f);
    }));
  }

  /** The song's metadata, or null (not a song, turned off, or not read yet: then it is read). */
  get(file: TFile | null): CachedMetadata | null {
    if (!file || !this.active || !this.plugin.isSong(file)) return null;
    const c = this.cache.get(file.path);
    if (!c) void this.load(file);
    return c ?? null;
  }

  private async load(file: TFile): Promise<void> {
    if (this.loading.has(file.path)) return;
    this.loading.add(file.path);
    try {
      const text = await this.plugin.app.vault.cachedRead(file);
      const frontmatter = songProperties(cp.parse(text));
      const old = this.cache.get(file.path);
      if (old && sameProperties(old.frontmatter, frontmatter)) return;
      const meta: CachedMetadata = { frontmatter };
      this.cache.set(file.path, meta);
      if (this.active) this.plugin.app.metadataCache.trigger("changed", file, text, meta);
    } catch (e) {
      console.debug(`ChordPro: could not read the properties of ${file.path}`, e);
    } finally {
      this.loading.delete(file.path);
    }
  }

  /** Tell listeners (open bases) to look again at every song read so far, after turning properties on or off. */
  announce(): void {
    const { vault, metadataCache } = this.plugin.app;
    for (const path of this.cache.keys()) {
      const f = vault.getAbstractFileByPath(path);
      if (f instanceof TFile) metadataCache.trigger("changed", f, "", metadataCache.getFileCache(f) ?? {});
    }
  }
}
