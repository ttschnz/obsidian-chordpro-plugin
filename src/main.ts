import { Plugin, PluginSettingTab, Setting, TFile, TFolder, Notice, normalizePath } from "obsidian";
import type {
  App, SettingDefinitionItem, SettingDropdownControl, SettingSliderControl, SettingTextControl, SettingToggleControl, TAbstractFile,
} from "obsidian";
import * as cp from "./chordpro.ts";
import { ChordProView, VIEW_TYPE, EXTENSIONS } from "./view.ts";
import { NewSongModal, FindSongModal } from "./modals.ts";
import { exportPdf, canExportPdf, installEngine, PDF_ENGINES, ExportCancelledError } from "./pdf.ts";
import { missingWasmAssets, removeEngine, ENGINE_INFO } from "./pdf-wasm.ts";
import { loadSettings, isSettingKey, setSetting } from "./settings.ts";
import type { ChordProSettings, SettingKey } from "./settings.ts";
import { errorMessage } from "./util.ts";

export default class ChordProPlugin extends Plugin {
  override settings: ChordProSettings = loadSettings(null);
  /** song path -> title, for the song finder */
  titles = new Map<string, string>();
  /** the chord added last, offered when adding the next one */
  lastChord = "";

  override async onload(): Promise<void> {
    this.settings = loadSettings(await this.loadData());

    this.registerView(VIEW_TYPE, (leaf) => new ChordProView(leaf, this));
    for (const ext of EXTENSIONS) {
      try { this.registerExtensions([ext], VIEW_TYPE); } catch (e) { console.debug(`ChordPro: .${ext} already registered`, e); }
    }

    this.addRibbonIcon("music", "Find song", () => new FindSongModal(this.app, this).open());
    this.addSettingTab(new ChordProSettingTab(this.app, this));
    this.addCommands();
    this.registerMenus();

    // keep a title index for the song finder, and per-song view settings across renames
    this.app.workspace.onLayoutReady(() => { void this.indexTitles(); });
    this.registerEvent(this.app.vault.on("modify", (f) => { void this.indexFile(f); }));
    this.registerEvent(this.app.vault.on("create", (f) => { void this.indexFile(f); }));
    this.registerEvent(this.app.vault.on("delete", (f) => this.titles.delete(f.path)));
    this.registerEvent(this.app.vault.on("rename", (f, old) => {
      this.titles.delete(old);
      void this.indexFile(f);
      const t = this.settings.viewTranspose;
      if (old in t) { t[f.path] = t[old]; delete t[old]; void this.saveSettings(); }
    }));
  }

  async saveSettings(): Promise<void> { await this.saveData(this.settings); }

  // ------------------------------------------------------------- helpers

  isSong(f: TAbstractFile | null): f is TFile { return f instanceof TFile && EXTENSIONS.includes(f.extension); }
  songFiles(): TFile[] { return this.app.vault.getFiles().filter((f) => this.isSong(f)); }

  async indexFile(f: TAbstractFile): Promise<void> {
    if (!this.isSong(f)) return;
    const doc = cp.parse(await this.app.vault.cachedRead(f));
    this.titles.set(f.path, cp.titleOf(doc) || f.basename);
  }
  async indexTitles(): Promise<void> { for (const f of this.songFiles()) await this.indexFile(f); }

  activeSongView(): ChordProView | null {
    const v = this.app.workspace.getActiveViewOfType(ChordProView);
    return v?.file ? v : null;
  }

  refreshViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) if (leaf.view instanceof ChordProView) leaf.view.refresh();
  }

  /** Folder for a new song: the active song's folder, else the configured one. */
  defaultFolder(): string {
    const f = this.app.workspace.getActiveFile();
    if (f && this.isSong(f)) return f.parent?.path ?? "";
    return this.settings.songsFolder;
  }

  nextNumber(folder: string): number {
    const dir = this.app.vault.getAbstractFileByPath(normalizePath(folder || "/"));
    if (!(dir instanceof TFolder)) return 1;
    const nums = dir.children.filter((f) => this.isSong(f)).map((f) => +(f.name.match(/^(\d+)_/)?.[1] ?? 0));
    return nums.length ? Math.max(...nums) + 1 : 1;
  }

  async pdf(files: TFile[], name: string): Promise<void> {
    try { await exportPdf(this, files, name); } catch (e) { if (!(e instanceof ExportCancelledError)) new Notice("PDF export failed:\n" + errorMessage(e), 10000); }
  }

  // ------------------------------------------------------------ commands

  addCommands(): void {
    const withView = (fn: (v: ChordProView) => void, pred: (v: ChordProView) => boolean = () => true) => (checking: boolean): boolean => {
      const v = this.activeSongView();
      if (!v || !pred(v)) return false;
      if (!checking) fn(v);
      return true;
    };
    const toggle = (key: "tones" | "german") => () => { this.settings[key] = !this.settings[key]; void this.saveSettings(); this.refreshViews(); };
    this.addCommand({ id: "new-song", name: "New song", callback: () => new NewSongModal(this.app, this).open() });
    this.addCommand({ id: "find-song", name: "Find song", callback: () => new FindSongModal(this.app, this).open() });
    this.addCommand({ id: "toggle-reading", name: "Toggle reading view / editing", checkCallback: withView((v) => v.toggleReading()) });
    this.addCommand({ id: "toggle-source", name: "Toggle source / chord editing", checkCallback: withView((v) => v.toggleSource(), (v) => v.mode !== "view") });
    this.addCommand({ id: "view-up", name: "Reading view: show a semitone higher", checkCallback: withView((v) => { void v.setViewOffset(v.viewOffset() + 1); }, (v) => v.mode === "view") });
    this.addCommand({ id: "view-down", name: "Reading view: show a semitone lower", checkCallback: withView((v) => { void v.setViewOffset(v.viewOffset() - 1); }, (v) => v.mode === "view") });
    this.addCommand({ id: "view-original", name: "Reading view: show original key", checkCallback: withView((v) => { void v.setViewOffset(0); }, (v) => v.mode === "view") });
    this.addCommand({ id: "toggle-tones", name: "Toggle chord tones", callback: toggle("tones") });
    this.addCommand({ id: "toggle-fullscreen", name: "Toggle fullscreen", checkCallback: withView((v) => { void v.setFullscreen(!v.fullscreen); }, (v) => v.mode !== "source") });
    this.addCommand({ id: "toggle-german", name: "Toggle German note names", callback: toggle("german") });
    this.addCommand({
      id: "export-pdf", name: "Export song as PDF (ChordPro)",
      checkCallback: withView((v) => { if (v.file) void this.pdf([v.file], v.file.basename); }, () => canExportPdf()),
    });
  }

  registerMenus(): void {
    this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => {
      if (file instanceof TFolder) {
        menu.addItem((i) => i.setTitle("New song").setIcon("music").setSection("action-primary")
          .onClick(() => new NewSongModal(this.app, this, file.path).open()));
        const songs = file.children.filter((f) => this.isSong(f)).sort((a, b) => a.name.localeCompare(b.name));
        if (songs.length && canExportPdf()) {
          menu.addItem((i) => i.setTitle("Export songs as PDF songbook").setIcon("file-output")
            .onClick(() => this.pdf(songs, file.isRoot() ? "songs" : file.name)));
        }
      } else if (this.isSong(file) && canExportPdf()) {
        menu.addItem((i) => i.setTitle("Export as PDF").setIcon("file-output").onClick(() => this.pdf([file], file.basename)));
      }
    }));
  }
}

// ---------------------------------------------------------------- settings tab
// The settings are described once (sections()) and shown in two ways:
//  - Obsidian 1.13 and later call getSettingDefinitions() and render them (they then also appear
//    in Obsidian's settings search); display() is not called when that returns definitions.
//  - Older versions don't know getSettingDefinitions() and call display(), which renders the
//    same rows with the Setting API.
// The two rows that change at runtime (transpositions, built-in engine) are rendered by the
// plugin in both cases and update themselves in place.

type Control = SettingDropdownControl<SettingKey> | SettingTextControl<SettingKey> | SettingToggleControl<SettingKey> | SettingSliderControl<SettingKey>;
type Row = { name: string; desc?: string; control: Control } | { name: string; desc?: string; render: (setting: Setting) => void };
interface Section { heading?: string; rows: Row[] }

class ChordProSettingTab extends PluginSettingTab {
  plugin: ChordProPlugin;

  constructor(app: App, plugin: ChordProPlugin) { super(app, plugin); this.plugin = plugin; }

  private sections(): Section[] {
    return [{
      rows: [
        { name: "Open songs in", control: { type: "dropdown", key: "defaultMode", options: { view: "Reading view", edit: "Chord editing", source: "Source" } } },
        { name: "Folder for new songs", desc: "Used when no song is open.", control: { type: "text", key: "songsFolder" } },
        { name: "Columns", desc: "Use the full width: long songs flow into several columns instead of scrolling down.", control: { type: "toggle", key: "columns" } },
        { name: "Chord tones", desc: "Show the notes of every chord.", control: { type: "toggle", key: "tones" } },
        { name: "German note names", desc: "Tones and keys as H, B, Fis and fis-Moll. Chord names in files stay as written.", control: { type: "toggle", key: "german" } },
        { name: "Reading view text size", control: { type: "slider", key: "viewFontSize", min: 12, max: 40, step: 1 } },
        { name: "Editing text size", control: { type: "slider", key: "editFontSize", min: 12, max: 32, step: 1 } },
        { name: "Reading view transpositions", render: (setting) => this.transpositionsRow(setting) },
      ],
    }, {
      heading: "PDF export",
      rows: [
        { name: "Built-in engine", render: (setting) => this.engineRow(setting) },
        { name: "Engine", desc: "Automatic uses the chordpro program on desktop if it is installed, and the built-in engine otherwise.", control: { type: "dropdown", key: "pdfEngine", options: PDF_ENGINES } },
        { name: "ChordPro command", desc: "The chordpro program on desktop: a name on the PATH or a full path.", control: { type: "text", key: "chordproPath" } },
        { name: "ChordPro config", desc: "Vault path of a ChordPro config file (JSON). Empty: ChordPro's defaults.", control: { type: "text", key: "configPath" } },
        { name: "PDF folder", desc: "Vault folder for exported PDFs.", control: { type: "text", key: "pdfFolder" } },
        { name: "Open PDF after export", control: { type: "toggle", key: "openPdf" } },
      ],
    }];
  }

  // Obsidian 1.13+
  override getSettingDefinitions(): SettingDefinitionItem[] {
    return this.sections().map((section) => ({
      type: "group",
      heading: section.heading,
      items: section.rows.map((row) => ("control" in row
        ? { name: row.name, desc: row.desc, control: row.control }
        : { name: row.name, desc: row.desc, render: (setting: Setting) => row.render(setting) })),
    }));
  }

  override getControlValue(key: string): unknown {
    return isSettingKey(key) ? this.plugin.settings[key] : undefined;
  }

  override setControlValue(key: string, value: unknown): Promise<void> {
    return this.saveSetting(key, value);
  }

  // Obsidian before 1.13
  override display(): void {
    const { containerEl } = this;
    containerEl.empty();
    for (const section of this.sections()) {
      if (section.heading) new Setting(containerEl).setName(section.heading).setHeading();
      for (const row of section.rows) {
        const setting = new Setting(containerEl).setName(row.name);
        if (row.desc) setting.setDesc(row.desc);
        if ("control" in row) this.addControl(setting, row.control);
        else row.render(setting);
      }
    }
  }

  private addControl(setting: Setting, control: Control): void {
    const value: unknown = this.plugin.settings[control.key];
    const save = (v: unknown) => { void this.saveSetting(control.key, v); };
    switch (control.type) {
      case "dropdown":
        setting.addDropdown((d) => d.addOptions(control.options).setValue(typeof value === "string" ? value : "").onChange(save));
        break;
      case "text":
        setting.addText((t) => t.setValue(typeof value === "string" ? value : "").onChange(save));
        break;
      case "toggle":
        setting.addToggle((t) => t.setValue(value === true).onChange(save));
        break;
      case "slider":
        setting.addSlider((sl) => {
          sl.setLimits(control.min, control.max, control.step).setValue(typeof value === "number" ? value : control.min);
          // Before 1.13 a slider shows its value only with setDynamicTooltip(). The typings mark it
          // deprecated because 1.13+ shows the value inline, but this code only runs before 1.13.
          const legacySlider: { setDynamicTooltip?: () => unknown } = sl;
          legacySlider.setDynamicTooltip?.();
          sl.onChange(save);
        });
        break;
    }
  }

  /** Store a changed setting (text is trimmed) and show the change in the open songs. */
  private saveSetting(key: string, value: unknown): Promise<void> {
    if (!isSettingKey(key) || !setSetting(this.plugin.settings, key, typeof value === "string" ? value.trim() : value)) return Promise.resolve();
    const saved = this.plugin.saveSettings();
    this.plugin.refreshViews();
    return saved;
  }

  private transpositionsRow(setting: Setting): void {
    const s = this.plugin.settings;
    const n = Object.keys(s.viewTranspose).length;
    setting.setDesc(n ? `${n} song(s) are shown in a different key than written.` : "No song is shown transposed.")
      .addButton((b) => b.setButtonText("Reset all").setDisabled(!n).onClick(() => {
        s.viewTranspose = {};
        void this.plugin.saveSettings();
        this.plugin.refreshViews();
        setting.setDesc("No song is shown transposed.");
        b.setDisabled(true);
      }));
  }

  private engineRow(setting: Setting): void {
    setting.controlEl.empty();
    setting.setDesc("Checking…");
    void this.showEngineRow(setting);
  }

  private async showEngineRow(setting: Setting): Promise<void> {
    const missing = await missingWasmAssets(this.plugin);
    const mb = Math.round(Object.values(ENGINE_INFO.files).reduce((n, f) => n + f.size, 0) / 1048576);
    if (missing.length) {
      setting.setDesc(`ChordPro ${ENGINE_INFO.chordpro} for PDF export on any device. Not installed: ${mb} MB, downloaded from the plugin's GitHub releases.`)
        .addButton((b) => b.setButtonText("Download").setCta().onClick(async () => {
          b.setDisabled(true);
          try { await installEngine(this.plugin); } catch (e) { new Notice(errorMessage(e), 10000); }
          this.engineRow(setting);
        }));
    } else {
      setting.setDesc(`ChordPro ${ENGINE_INFO.chordpro} is installed (${mb} MB in the plugin folder).`)
        .addButton((b) => b.setButtonText("Remove").onClick(async () => { await removeEngine(this.plugin); this.engineRow(setting); }));
    }
  }
}
