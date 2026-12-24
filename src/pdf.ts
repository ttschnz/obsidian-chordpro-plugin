// PDF export through ChordPro 6 running in zeroperl (Perl compiled to WebAssembly) inside a Web
// Worker, on desktop and mobile alike. The engine files (zeroperl.wasm + chordpro-lib.tar, built by
// wasm/build-assets.mjs and attached to each plugin release) are downloaded into the plugin folder
// on first use, after the user agrees (see src/pdf-wasm.ts).
import { Notice, normalizePath, TFile, TFolder } from "obsidian";
import { renderPdfWasm, missingWasmAssets, wasmEngineLoaded, downloadEngine, engineDownloadSize, ENGINE_INFO, EngineOutdatedError } from "./pdf-wasm.ts";
import { confirmDialog } from "./modals.ts";
import { errorMessage } from "./util.ts";
import { ui } from "./i18n/index.ts";
import type ChordProPlugin from "./main.ts";

/** The user declined to download the engine. */
export class ExportCancelledError extends Error {
  readonly cancelled = true;
  constructor() { super("cancelled"); }
}

/** Gate for commands and menus: export always works, the built-in engine is downloaded on demand. */
export function canExportPdf(): boolean {
  return true;
}

/** Make sure the engine files are there: if not, ask and download them. */
async function ensureEngine(plugin: ChordProPlugin): Promise<void> {
  if ((await missingWasmAssets(plugin)).length) await askAndInstallEngine(plugin, false);
}

/** Ask before downloading the built-in engine (`outdated`: the installed one doesn't match), then install it. */
async function askAndInstallEngine(plugin: ChordProPlugin, outdated: boolean): Promise<void> {
  const ok = await confirmDialog(plugin.app, {
    title: ui.pdf.askTitle,
    text: (outdated ? ui.pdf.askOutdated + " " : "") + ui.pdf.ask(ENGINE_INFO.chordpro, mb(engineDownloadSize())),
    cta: ui.pdf.askDownload,
  });
  if (!ok) throw new ExportCancelledError();
  await installEngine(plugin);
}

const mb = (bytes: number) => Math.round(bytes / 1048576);

/** Download the built-in engine, with a progress notice. */
export async function installEngine(plugin: ChordProPlugin): Promise<void> {
  const notice = new Notice(ui.pdf.downloading(mb(engineDownloadSize())), 0);
  try {
    await downloadEngine(plugin, (i, n) => notice.setMessage(ui.pdf.downloadingFile(mb(engineDownloadSize()), i + 1, n)));
  } catch (e) {
    throw new Error(ui.pdf.downloadFailed(errorMessage(e)));
  } finally {
    notice.hide();
  }
  new Notice(ui.pdf.installed);
}

/**
 * Render `files` (in order) into one PDF at `<settings.pdfFolder>/<name>.pdf`
 * inside the vault and open it. Returns the created/updated file.
 */
export async function exportPdf(plugin: ChordProPlugin, files: TFile[], name: string): Promise<TFile> {
  const { app, settings } = plugin;
  await ensureEngine(plugin);

  const outFolder = normalizePath(settings.pdfFolder || "pdf");
  if (!(app.vault.getAbstractFileByPath(outFolder) instanceof TFolder)) await app.vault.createFolder(outFolder);
  const outRel = normalizePath(`${outFolder}/${name}.pdf`);
  const cfg = settings.configPath ? app.vault.getAbstractFileByPath(normalizePath(settings.configPath)) : null;

  const notice = new Notice(!wasmEngineLoaded() ? ui.pdf.renderingFirst : ui.pdf.rendering, 0);
  let pdf: TFile;
  try {
    const songs = await Promise.all(files.map(async (f) => ({ name: f.name, text: await app.vault.read(f) })));
    const config = cfg instanceof TFile ? await app.vault.read(cfg) : null;
    let r;
    try {
      r = await renderPdfWasm(plugin, songs, config);
    } catch (e) {
      if (!(e instanceof EngineOutdatedError)) throw e;
      await askAndInstallEngine(plugin, true);
      r = await renderPdfWasm(plugin, songs, config);
    }
    if (r.log.trim()) console.debug(`ChordPro (wasm, ${Math.round(r.ms)} ms):\n${r.log}`);
    const existing = app.vault.getAbstractFileByPath(outRel);
    if (existing instanceof TFile) { await app.vault.modifyBinary(existing, r.pdf); pdf = existing; }
    else pdf = await app.vault.createBinary(outRel, r.pdf);
  } finally {
    notice.hide();
  }
  if (settings.openPdf) await app.workspace.getLeaf("tab").openFile(pdf);
  new Notice(ui.pdf.written(outRel));
  return pdf;
}
