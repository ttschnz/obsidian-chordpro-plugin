import { Modal, Setting, FuzzySuggestModal, TFolder, normalizePath, Notice } from "obsidian";
import type { App, TFile, TextComponent } from "obsidian";
import * as cp from "./chordpro.ts";
import { EXTENSIONS } from "./view.ts";
import { errorMessage } from "./util.ts";
import type ChordProPlugin from "./main.ts";

type ImportFlag = "sections" | "splitSlashes" | "german";

/** "New song": paste or type lyrics (plain, chords-over-lyrics or ChordPro). */
export class NewSongModal extends Modal {
  plugin: ChordProPlugin;
  folder: string;
  title = "";
  text = "";
  file = "";
  fileTouched = false;
  opts: Record<ImportFlag, boolean>;
  titleInput: TextComponent | null = null;
  fileInput: TextComponent | null = null;
  textArea: HTMLTextAreaElement | null = null;
  preview: HTMLElement | null = null;
  errorEl: HTMLElement | null = null;

  constructor(app: App, plugin: ChordProPlugin, folder?: string) {
    super(app);
    this.plugin = plugin;
    this.folder = folder ?? plugin.defaultFolder();
    this.opts = { sections: true, splitSlashes: false, german: false };
  }

  override onOpen(): void {
    const { contentEl } = this;
    this.modalEl.addClass("cp-new-modal");
    this.titleEl.setText("New song");
    new Setting(contentEl).setName("Title").addText((t) => {
      this.titleInput = t;
      t.onChange((v) => { this.title = v; this.update(); });
      window.setTimeout(() => t.inputEl.focus(), 0);
    });
    new Setting(contentEl).setName("Folder").addText((t) => {
      t.setValue(this.folder);
      t.inputEl.setAttr("list", "cp-folders");
      const dl = contentEl.createEl("datalist", { attr: { id: "cp-folders" } });
      for (const f of this.app.vault.getAllLoadedFiles()) if (f instanceof TFolder && !f.isRoot()) dl.createEl("option", { value: f.path });
      t.onChange((v) => { this.folder = v.trim(); this.update(); });
    });
    new Setting(contentEl).setName("File name").addText((t) => {
      this.fileInput = t;
      t.onChange((v) => { this.file = v; this.fileTouched = true; });
    });
    contentEl.createDiv({ cls: "cp-new-hint", text: "Text: plain lyrics, chords written above the lyrics, or ChordPro." });
    const textArea = contentEl.createEl("textarea", { cls: "cp-new-text", attr: { spellcheck: "false", placeholder: "Paste or type the song here…" } });
    this.textArea = textArea;
    textArea.addEventListener("input", () => { this.text = textArea.value; this.update(); });
    const opt = (name: string, desc: string, key: ImportFlag) => new Setting(contentEl).setName(name).setDesc(desc)
      .addToggle((t) => t.setValue(this.opts[key]).onChange((v) => { this.opts[key] = v; this.update(); }));
    opt("Paragraphs become verses", "Headings like “Chorus:”, “Refrain”, “[Bridge]” start that section.", "sections");
    opt("Song-sheet slashes", "“/” is a line break, “//” starts a new section.", "splitSlashes");
    opt("German chord names", "h→Bm, B→Bb, fis→F#m.", "german");
    const det = contentEl.createEl("details");
    det.createEl("summary", { text: "Preview ChordPro" });
    this.preview = det.createEl("pre", { cls: "cp-new-preview" });
    this.errorEl = contentEl.createDiv({ cls: "cp-error" });
    new Setting(contentEl)
      .addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
      .addButton((b) => b.setButtonText("Create").setCta().onClick(() => { void this.create(); }));
    this.update();
  }

  content(): string {
    return cp.importText(this.text, { title: this.title, ...this.opts });
  }

  update(): void {
    if (!this.fileTouched && this.fileInput) {
      this.file = cp.fileNameFor(this.title, this.plugin.nextNumber(this.folder));
      this.fileInput.setValue(this.file);
    }
    if (this.preview) this.preview.setText(this.content());
  }

  async create(): Promise<void> {
    let name = this.file.trim();
    if (!name || /[\\/]/.test(name)) { this.errorEl?.setText("Enter a file name (without folders)."); return; }
    if (!EXTENSIONS.some((x) => name.endsWith("." + x))) name += ".cho";
    const folder = normalizePath(this.folder || "/");
    const path = normalizePath(folder === "/" ? name : `${folder}/${name}`);
    if (this.app.vault.getAbstractFileByPath(path)) { this.errorEl?.setText("A file with this name already exists."); return; }
    try {
      if (folder !== "/" && !this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder);
      const file = await this.app.vault.create(path, this.content());
      this.close();
      await this.app.workspace.getLeaf(false).openFile(file, { state: { mode: "edit" } });
      new Notice(`Created ${path}`);
    } catch (e) {
      this.errorEl?.setText(errorMessage(e));
    }
  }

  override onClose(): void { this.contentEl.empty(); }
}

/** Quick switcher over all songs, matching titles and file names. */
export class FindSongModal extends FuzzySuggestModal<TFile> {
  plugin: ChordProPlugin;
  constructor(app: App, plugin: ChordProPlugin) {
    super(app);
    this.plugin = plugin;
    this.setPlaceholder("Find a song by title or file name…");
  }
  getItems(): TFile[] { return this.plugin.songFiles(); }
  getItemText(f: TFile): string { return `${this.plugin.titles.get(f.path) ?? f.basename}  ·  ${f.path}`; }
  onChooseItem(f: TFile): void { void this.app.workspace.getLeaf(false).openFile(f); }
}

export interface ConfirmOptions {
  title: string;
  text: string;
  /** label of the confirming button */
  cta?: string;
}

/** Ask a yes/no question. Resolves to true if the user chose the action. */
export function confirmDialog(app: App, { title, text, cta = "OK" }: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const m = new Modal(app);
    let answer = false;
    m.titleEl.setText(title);
    m.contentEl.createEl("p", { text });
    new Setting(m.contentEl)
      .addButton((b) => b.setButtonText("Cancel").onClick(() => m.close()))
      .addButton((b) => b.setButtonText(cta).setCta().onClick(() => { answer = true; m.close(); }));
    m.onClose = () => resolve(answer);
    m.open();
  });
}
