// "Search song text": Obsidian's search only reads the content of Markdown and canvas files,
// so songs are searched here (matching in text-search.ts).
import { SuggestModal, Keymap, TFile } from "obsidian";
import type { App, TAbstractFile } from "obsidian";
import { indexSong, searchSongs } from "./text-search.ts";
import type { SongEntry, SongHit } from "./text-search.ts";
import type ChordProPlugin from "./main.ts";

/** The searchable text of every song, read when first searched and kept up to date. */
export class SongIndex {
  private entries = new Map<string, SongEntry>();
  private ready: Promise<void> | null = null;
  private plugin: ChordProPlugin;

  constructor(plugin: ChordProPlugin) {
    this.plugin = plugin;
    const { vault } = plugin.app;
    const update = (f: TAbstractFile) => { if (this.ready && plugin.isSong(f)) void this.read(f); };
    plugin.registerEvent(vault.on("create", update));
    plugin.registerEvent(vault.on("modify", update));
    plugin.registerEvent(vault.on("delete", (f) => { this.entries.delete(f.path); }));
    plugin.registerEvent(vault.on("rename", (f, old) => { this.entries.delete(old); update(f); }));
  }

  private async read(f: TFile): Promise<void> {
    try { this.entries.set(f.path, indexSong(f.path, await this.plugin.app.vault.cachedRead(f))); } catch (e) { console.debug("ChordPro: can't read", f.path, e); }
  }

  /** Reads every song file the first time; searching needs all of them. */
  async search(query: string): Promise<SongHit[]> {
    this.ready ??= Promise.all(this.plugin.app.vault.getFiles().filter((f) => this.plugin.isSong(f)).map((f) => this.read(f))).then(() => undefined);
    await this.ready;
    return searchSongs(this.entries.values(), query);
  }
}

export class SongSearchModal extends SuggestModal<SongHit> {
  private plugin: ChordProPlugin;

  constructor(app: App, plugin: ChordProPlugin) {
    super(app);
    this.plugin = plugin;
    this.setPlaceholder("Search song text, titles and artists");
    this.emptyStateText = "No song contains these words.";
    this.setInstructions([
      { command: "↑↓", purpose: "to navigate" },
      { command: "↵", purpose: "to open" },
      { command: "esc", purpose: "to dismiss" },
    ]);
  }

  getSuggestions(query: string): Promise<SongHit[]> { return this.plugin.songIndex.search(query); }

  renderSuggestion(hit: SongHit, el: HTMLElement): void {
    el.addClass("cp-search-hit");
    const head = el.createDiv();
    head.createSpan({ cls: "cp-search-title", text: hit.entry.title });
    if (hit.entry.info) head.createSpan({ cls: "cp-search-info", text: hit.entry.info });
    if (hit.line && hit.line.text !== hit.entry.title) el.createDiv({ cls: "cp-search-line", text: hit.line.text });
    el.createDiv({ cls: "cp-search-path", text: hit.entry.path });
  }

  onChooseSuggestion(hit: SongHit, evt: MouseEvent | KeyboardEvent): void {
    const file = this.app.vault.getAbstractFileByPath(hit.entry.path);
    if (!(file instanceof TFile)) return;
    void this.app.workspace.getLeaf(Keymap.isModEvent(evt)).openFile(file, hit.line ? { eState: { line: hit.line.li } } : undefined);
  }
}
