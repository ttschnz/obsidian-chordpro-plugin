import { Plugin, PluginSettingTab, Setting, TFile, TFolder, Notice, normalizePath, getLanguage, moment, requireApiVersion } from "obsidian";
import type {
  App, SettingDefinitionItem, SettingDropdownControl, SettingSliderControl, SettingTextControl, SettingToggleControl, TAbstractFile,
} from "obsidian";
import { ChordProView, VIEW_TYPE, EXTENSIONS } from "./view.ts";
import { NewSongModal } from "./modals.ts";
import { SongIndex, SongSearchModal } from "./search.ts";
import { exportPdf, canExportPdf, installEngine, ExportCancelledError } from "./pdf.ts";
import { missingWasmAssets, removeEngine, ENGINE_INFO } from "./pdf-wasm.ts";
import { loadSettings, isSettingKey, setSetting } from "./settings.ts";
import type { ChordProSettings, SettingKey } from "./settings.ts";
import { errorMessage } from "./util.ts";
import { SongPropertyCache } from "./properties.ts";
import { ui, setLanguage } from "./i18n/index.ts";

export default class ChordProPlugin extends Plugin {
  /** song metadata as properties (Bases) */
  songProperties = new SongPropertyCache(this);
  override settings: ChordProSettings = loadSettings(null);
  /** the chord added last, offered when adding the next one */
  lastChord = "";
  /** song text for "Search song text"; files are read on the first search */
  songIndex!: SongIndex;

  override async onload(): Promise<void> {
    // Obsidian restarts to change its language (before 1.8.7, moment has it)
    setLanguage(requireApiVersion("1.8.7") ? getLanguage() : moment.locale());
    this.settings = loadSettings(await this.loadData());

    this.registerView(VIEW_TYPE, (leaf) => new ChordProView(leaf, this));
    for (const ext of EXTENSIONS) {
      try { this.registerExtensions([ext], VIEW_TYPE); } catch (e) { console.debug(`ChordPro: .${ext} already registered`, e); }
    }

    this.songIndex = new SongIndex(this);
    this.addRibbonIcon("text-search", ui.commands.searchText, () => new SongSearchModal(this.app, this).open());
    this.addSettingTab(new ChordProSettingTab(this.app, this));
    this.addCommands();
    this.registerMenus();

    // keep per-song view settings across renames
    this.registerEvent(this.app.vault.on("rename", (f, old) => {
      const t = this.settings.viewTranspose;
      if (old in t) { t[f.path] = t[old]; delete t[old]; void this.saveSettings(); }
    }));
    this.songProperties.install();
  }

  async saveSettings(): Promise<void> { await this.saveData(this.settings); }

  // ------------------------------------------------------------- helpers

  isSong(f: TAbstractFile | null): f is TFile { return f instanceof TFile && EXTENSIONS.includes(f.extension); }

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
    try { await exportPdf(this, files, name); } catch (e) { if (!(e instanceof ExportCancelledError)) new Notice(ui.pdf.failed(errorMessage(e)), 10000); }
  }

  // ------------------------------------------------------------ commands

  addCommands(): void {
    const withView = (fn: (v: ChordProView) => void, pred: (v: ChordProView) => boolean = () => true) => (checking: boolean): boolean => {
      const v = this.activeSongView();
      if (!v || !pred(v)) return false;
      if (!checking) fn(v);
      return true;
    };
    const toggle = (key: "tones" | "german" | "numbers") => () => { this.settings[key] = !this.settings[key]; void this.saveSettings(); this.refreshViews(); };
    this.addCommand({ id: "new-song", name: ui.commands.newSong, callback: () => new NewSongModal(this.app, this).open() });
    this.addCommand({ id: "search-text", name: ui.commands.searchText, callback: () => new SongSearchModal(this.app, this).open() });
    this.addCommand({ id: "toggle-reading", name: ui.commands.toggleReading, checkCallback: withView((v) => v.toggleReading()) });
    this.addCommand({ id: "toggle-source", name: ui.commands.toggleSource, checkCallback: withView((v) => v.toggleSource(), (v) => v.mode !== "view") });
    this.addCommand({ id: "view-up", name: ui.commands.viewUp, checkCallback: withView((v) => { void v.setViewOffset(v.viewOffset() + 1); }, (v) => v.mode === "view") });
    this.addCommand({ id: "view-down", name: ui.commands.viewDown, checkCallback: withView((v) => { void v.setViewOffset(v.viewOffset() - 1); }, (v) => v.mode === "view") });
    this.addCommand({ id: "view-original", name: ui.commands.viewOriginal, checkCallback: withView((v) => { void v.setViewOffset(0); }, (v) => v.mode === "view") });
    this.addCommand({ id: "reset-text-size", name: ui.commands.resetTextSize, checkCallback: withView((v) => { void v.resetFontSize(); }, (v) => v.mode === "view") });
    this.addCommand({ id: "toggle-tones", name: ui.commands.toggleTones, callback: toggle("tones") });
    this.addCommand({ id: "toggle-fullscreen", name: ui.commands.toggleFullscreen, checkCallback: withView((v) => { void v.setFullscreen(!v.fullscreen); }, (v) => v.mode !== "source") });
    this.addCommand({ id: "toggle-german", name: ui.commands.toggleGerman, callback: toggle("german") });
    this.addCommand({ id: "toggle-numbers", name: ui.commands.toggleNumbers, checkCallback: withView(toggle("numbers"), (v) => v.mode !== "source") });
    this.addCommand({
      id: "export-pdf", name: ui.commands.exportPdf,
      checkCallback: withView((v) => { if (v.file) void this.pdf([v.file], v.file.basename); }, () => canExportPdf()),
    });
  }

  registerMenus(): void {
    this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => {
      if (file instanceof TFolder) {
        menu.addItem((i) => i.setTitle(ui.menu.newSong).setIcon("music").setSection("action-primary")
          .onClick(() => new NewSongModal(this.app, this, file.path).open()));
        const songs = file.children.filter((f) => this.isSong(f)).sort((a, b) => a.name.localeCompare(b.name));
        if (songs.length && canExportPdf()) {
          menu.addItem((i) => i.setTitle(ui.menu.exportSongbook).setIcon("file-output")
            .onClick(() => this.pdf(songs, file.isRoot() ? "songs" : file.name)));
        }
      } else if (this.isSong(file) && canExportPdf()) {
        menu.addItem((i) => i.setTitle(ui.menu.exportPdf).setIcon("file-output").onClick(() => this.pdf([file], file.basename)));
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
    const s = ui.settings;
    return [{
      rows: [
        { name: s.defaultMode, control: { type: "dropdown", key: "defaultMode", options: { view: s.modeView, edit: s.modeEdit, source: s.modeSource } } },
        { name: s.songsFolder, desc: s.songsFolderDesc, control: { type: "text", key: "songsFolder" } },
        { name: s.columns, desc: s.columnsDesc, control: { type: "toggle", key: "columns" } },
        { name: s.tones, desc: s.tonesDesc, control: { type: "toggle", key: "tones" } },
        { name: s.german, desc: s.germanDesc, control: { type: "toggle", key: "german" } },
        { name: s.numbers, desc: s.numbersDesc, control: { type: "toggle", key: "numbers" } },
        { name: s.viewFontSize, control: { type: "slider", key: "viewFontSize", min: 12, max: 40, step: 1 } },
        { name: s.editFontSize, control: { type: "slider", key: "editFontSize", min: 12, max: 32, step: 1 } },
        { name: s.transpositions, render: (setting) => this.transpositionsRow(setting) },
        {
          name: s.properties,
          desc: s.propertiesDesc,
          control: { type: "toggle", key: "properties" },
        },
      ],
    }, {
      heading: s.pdfHeading,
      rows: [
        { name: s.engine, render: (setting) => this.engineRow(setting) },
        { name: s.configPath, desc: s.configPathDesc, control: { type: "text", key: "configPath" } },
        { name: s.pdfFolder, desc: s.pdfFolderDesc, control: { type: "text", key: "pdfFolder" } },
        { name: s.openPdf, control: { type: "toggle", key: "openPdf" } },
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
    if (key === "properties") this.plugin.songProperties.announce();
    return saved;
  }

  private transpositionsRow(setting: Setting): void {
    const s = this.plugin.settings;
    const n = Object.keys(s.viewTranspose).length;
    setting.setDesc(n ? ui.settings.transpositionsCount(n) : ui.settings.transpositionsNone)
      .addButton((b) => b.setButtonText(ui.settings.transpositionsReset).setDisabled(!n).onClick(() => {
        s.viewTranspose = {};
        void this.plugin.saveSettings();
        this.plugin.refreshViews();
        setting.setDesc(ui.settings.transpositionsNone);
        b.setDisabled(true);
      }));
  }

  private engineRow(setting: Setting): void {
    setting.controlEl.empty();
    setting.setDesc(ui.settings.engineChecking);
    void this.showEngineRow(setting);
  }

  private async showEngineRow(setting: Setting): Promise<void> {
    const missing = await missingWasmAssets(this.plugin);
    const mb = Math.round(Object.values(ENGINE_INFO.files).reduce((n, f) => n + f.size, 0) / 1048576);
    if (missing.length) {
      setting.setDesc(ui.settings.engineMissing(ENGINE_INFO.chordpro, mb))
        .addButton((b) => b.setButtonText(ui.settings.engineDownload).setCta().onClick(async () => {
          b.setDisabled(true);
          try { await installEngine(this.plugin); } catch (e) { new Notice(errorMessage(e), 10000); }
          this.engineRow(setting);
        }));
    } else {
      setting.setDesc(ui.settings.engineInstalled(ENGINE_INFO.chordpro, mb))
        .addButton((b) => b.setButtonText(ui.settings.engineRemove).onClick(async () => { await removeEngine(this.plugin); this.engineRow(setting); }));
    }
  }
}
