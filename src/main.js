import { Plugin, PluginSettingTab, Setting, TFile, TFolder, Notice, normalizePath } from "obsidian";
import * as cp from "./chordpro.js";
import { ChordProView, VIEW_TYPE, EXTENSIONS } from "./view.js";
import { NewSongModal, FindSongModal } from "./modals.js";
import { exportPdf, canExportPdf, installEngine, PDF_SETTING_DEFAULTS, PDF_ENGINES } from "./pdf.js";
import { missingWasmAssets, removeEngine, ENGINE_INFO } from "./pdf-wasm.js";

const DEFAULT_SETTINGS = {
  defaultMode: "view",      // mode a song opens in: view | edit | source
  songsFolder: "songs",     // default folder for new songs
  columns: true,            // multi-column layout to use the full width
  tones: false,             // show chord tones
  german: false,            // German note names for tones and keys
  germanInput: false,       // convert German chord names when typing chords
  clef: "treble",           // key signature staff
  viewFontSize: 20,
  editFontSize: 18,
  viewTranspose: {},        // path -> semitones, display-only transposition in reading view
  chordproPath: "chordpro", // desktop PDF export
  configPath: "",           // vault path of a ChordPro config (JSON); empty: ChordPro defaults
  pdfFolder: "pdf",
  openPdf: true,
  ...PDF_SETTING_DEFAULTS,  // pdfEngine: auto | native | wasm
};

export default class ChordProPlugin extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    this.settings.viewTranspose = { ...(this.settings.viewTranspose ?? {}) };
    this.titles = new Map();
    this.lastChord = "";

    this.registerView(VIEW_TYPE, (leaf) => new ChordProView(leaf, this));
    for (const ext of EXTENSIONS) {
      try { this.registerExtensions([ext], VIEW_TYPE); } catch (e) { console.debug(`ChordPro: .${ext} already registered`, e); }
    }

    this.addRibbonIcon("music", "Find song", () => new FindSongModal(this.app, this).open());
    this.addSettingTab(new ChordProSettingTab(this.app, this));
    this.addCommands();
    this.registerMenus();

    // keep a title index for the song finder, and per-song view settings across renames
    this.app.workspace.onLayoutReady(() => this.indexTitles());
    this.registerEvent(this.app.vault.on("modify", (f) => this.indexFile(f)));
    this.registerEvent(this.app.vault.on("create", (f) => this.indexFile(f)));
    this.registerEvent(this.app.vault.on("delete", (f) => this.titles.delete(f.path)));
    this.registerEvent(this.app.vault.on("rename", (f, old) => {
      this.titles.delete(old);
      this.indexFile(f);
      const t = this.settings.viewTranspose;
      if (old in t) { t[f.path] = t[old]; delete t[old]; this.saveSettings(); }
    }));
  }

  async saveSettings() { await this.saveData(this.settings); }

  // ------------------------------------------------------------- helpers

  isSong(f) { return f instanceof TFile && EXTENSIONS.includes(f.extension); }
  songFiles() { return this.app.vault.getFiles().filter((f) => this.isSong(f)); }

  async indexFile(f) {
    if (!this.isSong(f)) return;
    const doc = cp.parse(await this.app.vault.cachedRead(f));
    this.titles.set(f.path, cp.titleOf(doc) || f.basename);
  }
  async indexTitles() { for (const f of this.songFiles()) await this.indexFile(f); }

  activeSongView() {
    const v = this.app.workspace.getActiveViewOfType(ChordProView);
    return v?.file ? v : null;
  }

  refreshViews() {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) leaf.view.refresh?.();
  }

  /** Folder for a new song: the active song's folder, else the configured one. */
  defaultFolder() {
    const f = this.app.workspace.getActiveFile();
    if (f && this.isSong(f)) return f.parent?.path ?? "";
    return this.settings.songsFolder;
  }

  nextNumber(folder) {
    const dir = this.app.vault.getAbstractFileByPath(normalizePath(folder || "/"));
    if (!(dir instanceof TFolder)) return 1;
    const nums = dir.children.filter((f) => this.isSong(f)).map((f) => +(f.name.match(/^(\d+)_/)?.[1] ?? 0));
    return nums.length ? Math.max(...nums) + 1 : 1;
  }

  async pdf(files, name) {
    try { await exportPdf(this, files, name); } catch (e) { if (!e.cancelled) new Notice("PDF export failed:\n" + e.message, 10000); }
  }

  // ------------------------------------------------------------ commands

  addCommands() {
    const withView = (fn, pred = () => true) => (checking) => {
      const v = this.activeSongView();
      if (!v || !pred(v)) return false;
      if (!checking) fn(v);
      return true;
    };
    this.addCommand({ id: "new-song", name: "New song", callback: () => new NewSongModal(this.app, this).open() });
    this.addCommand({ id: "find-song", name: "Find song", callback: () => new FindSongModal(this.app, this).open() });
    this.addCommand({ id: "toggle-reading", name: "Toggle reading view / editing", checkCallback: withView((v) => v.toggleReading()) });
    this.addCommand({ id: "toggle-source", name: "Toggle source / chord editing", checkCallback: withView((v) => v.toggleSource(), (v) => v.mode !== "view") });
    this.addCommand({ id: "view-up", name: "Reading view: show a semitone higher", checkCallback: withView((v) => v.setViewOffset(v.viewOffset() + 1), (v) => v.mode === "view") });
    this.addCommand({ id: "view-down", name: "Reading view: show a semitone lower", checkCallback: withView((v) => v.setViewOffset(v.viewOffset() - 1), (v) => v.mode === "view") });
    this.addCommand({ id: "view-original", name: "Reading view: show original key", checkCallback: withView((v) => v.setViewOffset(0), (v) => v.mode === "view") });
    this.addCommand({ id: "toggle-tones", name: "Toggle chord tones", callback: () => { this.settings.tones = !this.settings.tones; this.saveSettings(); this.refreshViews(); } });
    this.addCommand({ id: "toggle-fullscreen", name: "Toggle fullscreen", checkCallback: withView((v) => v.setFullscreen(!v.fullscreen), (v) => v.mode !== "source") });
    this.addCommand({ id: "toggle-german", name: "Toggle German note names", callback: () => { this.settings.german = !this.settings.german; this.saveSettings(); this.refreshViews(); } });
    this.addCommand({
      id: "export-pdf", name: "Export song as PDF (ChordPro)",
      checkCallback: withView((v) => this.pdf([v.file], v.file.basename), () => canExportPdf()),
    });
  }

  registerMenus() {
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

class ChordProSettingTab extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }

  display() {
    const { containerEl } = this;
    const s = this.plugin.settings;
    const save = () => { this.plugin.saveSettings(); this.plugin.refreshViews(); };
    containerEl.empty();

    new Setting(containerEl).setName("Open songs in").addDropdown((d) => d
      .addOptions({ view: "Reading view", edit: "Chord editing", source: "Source" })
      .setValue(s.defaultMode).onChange((v) => { s.defaultMode = v; save(); }));
    new Setting(containerEl).setName("Folder for new songs").setDesc("Used when no song is open.")
      .addText((t) => t.setValue(s.songsFolder).onChange((v) => { s.songsFolder = v.trim(); save(); }));
    new Setting(containerEl).setName("Columns").setDesc("Use the full width: long songs flow into several columns instead of scrolling down.")
      .addToggle((t) => t.setValue(s.columns).onChange((v) => { s.columns = v; save(); }));
    new Setting(containerEl).setName("Chord tones").setDesc("Show the notes of every chord.")
      .addToggle((t) => t.setValue(s.tones).onChange((v) => { s.tones = v; save(); }));
    new Setting(containerEl).setName("German note names").setDesc("Tones and keys as H, B, Fis and fis-Moll. Chord names in files stay as written.")
      .addToggle((t) => t.setValue(s.german).onChange((v) => { s.german = v; save(); }));
    new Setting(containerEl).setName("Reading view text size")
      .addSlider((sl) => sl.setLimits(12, 40, 1).setValue(s.viewFontSize).setDynamicTooltip().onChange((v) => { s.viewFontSize = v; save(); }));
    new Setting(containerEl).setName("Editing text size")
      .addSlider((sl) => sl.setLimits(12, 32, 1).setValue(s.editFontSize).setDynamicTooltip().onChange((v) => { s.editFontSize = v; save(); }));
    const n = Object.keys(s.viewTranspose).length;
    new Setting(containerEl).setName("Reading view transpositions")
      .setDesc(n ? `${n} song(s) are shown in a different key than written.` : "No song is shown transposed.")
      .addButton((b) => b.setButtonText("Reset all").setDisabled(!n).onClick(() => { s.viewTranspose = {}; save(); this.display(); }));

    new Setting(containerEl).setName("PDF export").setHeading();
    const engineRow = new Setting(containerEl).setName("Built-in engine").setDesc("Checking…");
    void this.showEngineRow(engineRow);
    this.addPdfSettings(containerEl, s, save);
  }

  async showEngineRow(engineRow) {
    const missing = await missingWasmAssets(this.plugin);
    const mb = Math.round(Object.values(ENGINE_INFO.files).reduce((n, f) => n + f.size, 0) / 1048576);
    if (missing.length) {
      engineRow.setDesc(`ChordPro ${ENGINE_INFO.chordpro} for PDF export on any device. Not installed: ${mb} MB, downloaded from the plugin's GitHub releases.`)
        .addButton((b) => b.setButtonText("Download").setCta().onClick(async () => {
          b.setDisabled(true);
          try { await installEngine(this.plugin); } catch (e) { new Notice(e.message, 10000); }
          this.display();
        }));
    } else {
      engineRow.setDesc(`ChordPro ${ENGINE_INFO.chordpro} is installed (${mb} MB in the plugin folder).`)
        .addButton((b) => b.setButtonText("Remove").onClick(async () => { await removeEngine(this.plugin); this.display(); }));
    }
  }

  addPdfSettings(containerEl, s, save) {
    new Setting(containerEl).setName("Engine")
      .setDesc("Automatic uses the chordpro program on desktop if it is installed, and the built-in engine otherwise.")
      .addDropdown((d) => d.addOptions(PDF_ENGINES).setValue(s.pdfEngine).onChange((v) => { s.pdfEngine = v; save(); }));
    new Setting(containerEl).setName("ChordPro command").setDesc("The chordpro program on desktop: a name on the PATH or a full path.")
      .addText((t) => t.setValue(s.chordproPath).onChange((v) => { s.chordproPath = v.trim(); save(); }));
    new Setting(containerEl).setName("ChordPro config").setDesc("Vault path of a ChordPro config file (JSON). Empty: ChordPro's defaults.")
      .addText((t) => t.setValue(s.configPath).onChange((v) => { s.configPath = v.trim(); save(); }));
    new Setting(containerEl).setName("PDF folder").setDesc("Vault folder for exported PDFs.")
      .addText((t) => t.setValue(s.pdfFolder).onChange((v) => { s.pdfFolder = v.trim(); save(); }));
    new Setting(containerEl).setName("Open PDF after export")
      .addToggle((t) => t.setValue(s.openPdf).onChange((v) => { s.openPdf = v; save(); }));
  }
}
