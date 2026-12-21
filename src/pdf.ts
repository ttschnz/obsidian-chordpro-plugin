// PDF export through ChordPro, with two engines:
//   native  the `chordpro` CLI via Node's child_process (desktop only; required lazily so the
//           plugin still loads on mobile)
//   wasm    the same ChordPro 6 running in zeroperl (Perl compiled to WebAssembly) inside a Web
//           Worker; works on desktop and mobile. Its files (zeroperl.wasm + chordpro-lib.tar, built
//           by wasm/build-assets.mjs) are downloaded into the plugin folder on first use, after the
//           user agrees (see src/pdf-wasm.ts).
// Setting `pdfEngine`: "auto" (native on desktop if the chordpro executable works, else wasm),
// "native" or "wasm".
import { Platform, FileSystemAdapter, Notice, normalizePath, TFile, TFolder } from "obsidian";
import type { TAbstractFile } from "obsidian";
import { renderPdfWasm, missingWasmAssets, wasmEngineLoaded, downloadEngine, engineDownloadSize, ENGINE_INFO, EngineOutdatedError } from "./pdf-wasm.ts";
import { confirmDialog } from "./modals.ts";
import { errorMessage } from "./util.ts";
import type ChordProPlugin from "./main.ts";
import type { PdfEngine } from "./settings.ts";

/** Choices for a settings dropdown (value -> label). */
export const PDF_ENGINES: Record<PdfEngine, string> = {
  auto: "Automatic (installed chordpro on desktop, else built-in)",
  native: "Installed chordpro program (desktop only)",
  wasm: "Built-in engine (desktop and mobile)",
};

/** The user declined to download the engine. */
export class ExportCancelledError extends Error {
  readonly cancelled = true;
  constructor() { super("cancelled"); }
}

const nativeProbe = new Map<string, Promise<boolean>>(); // chordpro path -> works

/** Gate for commands and menus: export always works, the built-in engine is downloaded on demand. */
export function canExportPdf(): boolean {
  return true;
}

/** Node's child_process, through Electron's require(): the desktop app only (mobile has no Node). */
function childProcess(): typeof import("child_process") {
  if (!Platform.isDesktopApp || !window.require) throw new Error("The native chordpro engine needs the desktop app.");
  return window.require("child_process");
}

function nativeWorks(cmd: string): Promise<boolean> {
  if (!Platform.isDesktopApp) return Promise.resolve(false);
  let probe = nativeProbe.get(cmd);
  if (!probe) {
    probe = new Promise<boolean>((resolve) => {
      try {
        const { execFile } = childProcess();
        execFile(cmd, ["--version"], { timeout: 20000 }, (err, stdout) => resolve(!err && /chordpro/i.test(String(stdout))));
      } catch { resolve(false); }
    });
    nativeProbe.set(cmd, probe);
  }
  return probe;
}

/** Decide which engine to use. Returns "native" | "wasm"; throws with an explanation if none works. */
async function chooseEngine(plugin: ChordProPlugin): Promise<"native" | "wasm"> {
  const { settings } = plugin;
  const want = settings.pdfEngine || "auto";
  const cmd = settings.chordproPath || "chordpro";
  const localVault = plugin.app.vault.adapter instanceof FileSystemAdapter;
  if (want === "native") {
    if (Platform.isDesktopApp && localVault) return "native";
    new Notice("The native chordpro engine needs the desktop app; using the built-in engine.");
    return "wasm";
  }
  if (want === "auto" && Platform.isDesktopApp && localVault && (await nativeWorks(cmd))) return "native";
  const missing = await missingWasmAssets(plugin);
  if (!missing.length) return "wasm";
  await askAndInstallEngine(plugin, false);
  return "wasm";
}

/** Ask before downloading the built-in engine (`outdated`: the installed one doesn't match), then install it. */
async function askAndInstallEngine(plugin: ChordProPlugin, outdated: boolean): Promise<void> {
  const want = plugin.settings.pdfEngine || "auto";
  const cmd = plugin.settings.chordproPath || "chordpro";
  const ok = await confirmDialog(plugin.app, {
    title: "Download the PDF engine?",
    text: (outdated ? `The PDF engine in the plugin folder doesn't match this plugin version. ` : "") +
      `PDF export runs ChordPro ${ENGINE_INFO.chordpro} inside Obsidian. Its files (${mb(engineDownloadSize())}) ` +
      `are downloaded once from the plugin's GitHub releases and stored in the plugin folder.` +
      (!outdated && want === "auto" && Platform.isDesktopApp ? ` Alternatively, install ChordPro and set "ChordPro command" in the settings (no "${cmd}" found).` : ""),
    cta: "Download",
  });
  if (!ok) throw new ExportCancelledError();
  await installEngine(plugin);
}

const mb = (n: number) => `${Math.round(n / 1048576)} MB`;

/** Download the built-in engine, with a progress notice. */
export async function installEngine(plugin: ChordProPlugin): Promise<void> {
  const notice = new Notice(`Downloading the PDF engine (${mb(engineDownloadSize())})…`, 0);
  try {
    await downloadEngine(plugin, (i, n) => notice.setMessage(`Downloading the PDF engine (${mb(engineDownloadSize())}), file ${i + 1} of ${n}…`));
  } catch (e) {
    throw new Error(`Could not download the PDF engine: ${errorMessage(e)}`);
  } finally {
    notice.hide();
  }
  new Notice("PDF engine installed.");
}

/**
 * Render `files` (in order) into one PDF at `<settings.pdfFolder>/<name>.pdf`
 * inside the vault and open it. Returns the created/updated file.
 */
export async function exportPdf(plugin: ChordProPlugin, files: TFile[], name: string): Promise<TFile | null> {
  const { app, settings } = plugin;
  const engine = await chooseEngine(plugin);

  const outFolder = normalizePath(settings.pdfFolder || "pdf");
  if (!(app.vault.getAbstractFileByPath(outFolder) instanceof TFolder)) await app.vault.createFolder(outFolder);
  const outRel = normalizePath(`${outFolder}/${name}.pdf`);
  const cfg = settings.configPath ? app.vault.getAbstractFileByPath(normalizePath(settings.configPath)) : null;

  const notice = new Notice(engine === "wasm" && !wasmEngineLoaded() ? "Rendering PDF… (starting the ChordPro engine)" : "Rendering PDF…", 0);
  let pdf: TFile | null;
  try {
    if (engine === "native") pdf = await exportNative(plugin, files, outRel, cfg);
    else {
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
    }
  } finally {
    notice.hide();
  }
  if (pdf && settings.openPdf) await app.workspace.getLeaf("tab").openFile(pdf);
  new Notice(`PDF written to ${outRel}`);
  return pdf;
}

async function exportNative(plugin: ChordProPlugin, files: TFile[], outRel: string, cfg: TAbstractFile | null): Promise<TFile | null> {
  const { app, settings } = plugin;
  const { execFile } = childProcess();
  const adapter = app.vault.adapter;
  if (!(adapter instanceof FileSystemAdapter)) throw new Error("The native chordpro engine needs a vault on disk.");
  const base = adapter.getBasePath();
  const args: string[] = [];
  if (cfg) args.push("--config", adapter.getFullPath(cfg.path));
  args.push(...files.map((f) => adapter.getFullPath(f.path)), "-o", adapter.getFullPath(outRel));

  await new Promise<void>((resolve, reject) => {
    execFile(settings.chordproPath || "chordpro", args, { cwd: base, timeout: 120000 }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message).trim().split("\n").slice(-6).join("\n")));
      else resolve();
    });
  });
  // make sure Obsidian notices the new/changed file
  for (let i = 0; i < 20 && !app.vault.getAbstractFileByPath(outRel); i++) await sleep(100);
  const out = app.vault.getAbstractFileByPath(outRel);
  return out instanceof TFile ? out : null;
}

const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));
