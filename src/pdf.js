// PDF export through ChordPro, with two engines:
//   native  the `chordpro` CLI via Node's child_process (desktop only; required lazily so the
//           plugin still loads on mobile)
//   wasm    the same ChordPro 6 running in zeroperl (Perl compiled to WebAssembly) inside a Web
//           Worker; works on desktop and mobile. Its files (zeroperl.wasm + chordpro-lib.tar, built
//           by wasm/build-assets.mjs) are downloaded into the plugin folder on first use, after the
//           user agrees (see src/pdf-wasm.js).
// Setting `pdfEngine`: "auto" (native on desktop if the chordpro executable works, else wasm),
// "native" or "wasm".
import { Platform, FileSystemAdapter, Notice, normalizePath, TFile, TFolder } from "obsidian";
import { renderPdfWasm, missingWasmAssets, wasmEngineLoaded, downloadEngine, engineDownloadSize, ENGINE_INFO } from "./pdf-wasm.js";
import { confirmDialog } from "./modals.js";

export const PDF_SETTING_DEFAULTS = { pdfEngine: "auto" };
/** Choices for a settings dropdown (value -> label). */
export const PDF_ENGINES = {
  auto: "Automatic (installed chordpro on desktop, else built-in)",
  native: "Installed chordpro program (desktop only)",
  wasm: "Built-in engine (desktop and mobile)",
};

const nativeProbe = new Map(); // chordpro path -> Promise<boolean>

/** Gate for commands and menus: export always works, the built-in engine is downloaded on demand. */
export function canExportPdf() {
  return true;
}

function nativeWorks(cmd) {
  if (!Platform.isDesktopApp) return Promise.resolve(false);
  if (!nativeProbe.has(cmd)) {
    nativeProbe.set(cmd, new Promise((resolve) => {
      try {
        const { execFile } = window.require("child_process");
        execFile(cmd, ["--version"], { timeout: 20000 }, (err, stdout) => resolve(!err && /chordpro/i.test(String(stdout))));
      } catch { resolve(false); }
    }));
  }
  return nativeProbe.get(cmd);
}

/** Decide which engine to use. Returns "native" | "wasm"; throws with an explanation if none works. */
async function chooseEngine(plugin) {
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
async function askAndInstallEngine(plugin, outdated) {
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
  if (!ok) { const e = new Error("cancelled"); e.cancelled = true; throw e; }
  await installEngine(plugin);
}

const mb = (n) => `${Math.round(n / 1048576)} MB`;

/** Download the built-in engine, with a progress notice. */
export async function installEngine(plugin) {
  const notice = new Notice(`Downloading the PDF engine (${mb(engineDownloadSize())})…`, 0);
  try {
    await downloadEngine(plugin, (i, n) => notice.setMessage(`Downloading the PDF engine (${mb(engineDownloadSize())}), file ${i + 1} of ${n}…`));
  } catch (e) {
    throw new Error(`Could not download the PDF engine: ${e.message}`);
  } finally {
    notice.hide();
  }
  new Notice("PDF engine installed.");
}

/**
 * Render `files` (TFile[], in order) into one PDF at `<settings.pdfFolder>/<name>.pdf`
 * inside the vault and open it. Returns the created/updated TFile.
 */
export async function exportPdf(plugin, files, name) {
  const { app, settings } = plugin;
  const engine = await chooseEngine(plugin);

  const outFolder = normalizePath(settings.pdfFolder || "pdf");
  if (!(app.vault.getAbstractFileByPath(outFolder) instanceof TFolder)) await app.vault.createFolder(outFolder);
  const outRel = normalizePath(`${outFolder}/${name}.pdf`);
  const cfg = settings.configPath && app.vault.getAbstractFileByPath(normalizePath(settings.configPath));

  const notice = new Notice(engine === "wasm" && !wasmEngineLoaded() ? "Rendering PDF… (starting the ChordPro engine)" : "Rendering PDF…", 0);
  let pdf;
  try {
    if (engine === "native") pdf = await exportNative(plugin, files, outRel, cfg);
    else {
      const songs = await Promise.all(files.map(async (f) => ({ name: f.name, text: await app.vault.read(f) })));
      const config = cfg instanceof TFile ? await app.vault.read(cfg) : null;
      let r;
      try {
        r = await renderPdfWasm(plugin, songs, config);
      } catch (e) {
        if (!e.outdatedAssets) throw e;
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

async function exportNative(plugin, files, outRel, cfg) {
  const { app, settings } = plugin;
  const { execFile } = window.require("child_process");
  const path = window.require("path");
  const base = app.vault.adapter.getBasePath();
  const args = [];
  if (cfg) args.push("--config", path.join(base, cfg.path));
  args.push(...files.map((f) => path.join(base, f.path)), "-o", path.join(base, outRel));

  await new Promise((resolve, reject) => {
    execFile(settings.chordproPath || "chordpro", args, { cwd: base, timeout: 120000 }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message).trim().split("\n").slice(-6).join("\n")));
      else resolve();
    });
  });
  // make sure Obsidian notices the new/changed file
  for (let i = 0; i < 20 && !app.vault.getAbstractFileByPath(outRel); i++) await sleep(100);
  return app.vault.getAbstractFileByPath(outRel);
}

const sleep = (ms) => new Promise((r) => window.setTimeout(r, ms));
