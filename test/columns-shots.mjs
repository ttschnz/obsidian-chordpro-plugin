// Screenshots of the column layout at several window sizes (manual visual check).
// Run: OBSIDIAN_HARNESS_TMP=<dir> node test/columns-shots.mjs <outdir>
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { launchObsidian } from "./harness.mjs";
import { longSong } from "./fixtures/long-song.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const out = process.argv[2] ?? join(tmpdir(), "cp-columns");
mkdirSync(out, { recursive: true });
const vault = mkdtempSync(join(tmpdir(), "cp-cols-"));
const SONGS = { "long.cho": longSong("Long Test Song", 10, 4), "medium.cho": longSong("Medium Test Song", 5, 4), "short.cho": longSong("Short Test Song", 2, 3) };
mkdirSync(join(vault, "songs"), { recursive: true });
for (const [f, text] of Object.entries(SONGS)) writeFileSync(join(vault, "songs", f), text);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ob = await launchObsidian({ vaultDir: vault, pluginId: "chordpro-songs", pluginDir: join(here, "..", "dist"), width: 1500, height: 950 });
try {
  const open = async (p, mode = "view") => {
    await ob.js(`app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(${JSON.stringify("songs/" + p)}), { state: { mode: ${JSON.stringify(mode)} } })`);
    await ob.waitFor(`!!document.querySelector(".cp-mode-${mode} .cp-chord")`, "song open");
    await sleep(400);
  };
  const size = async (w, h) => { await ob.cdp("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await ob.js(`app.workspace.trigger("resize"); app.workspace.onLayoutChange?.()`).catch(() => {}); await sleep(600); };
  const info = () => ob.js(`(() => { const v = app.workspace.activeLeaf.view; const s = v.songEl; return { cols: s.style.getPropertyValue("--cp-cols"), colW: s.style.getPropertyValue("--cp-col-width"), paged: v.paged, scrollW: v.scrollEl.scrollWidth, clientW: v.scrollEl.clientWidth, scrollH: v.scrollEl.scrollHeight, clientH: v.scrollEl.clientHeight, colEls: s.querySelectorAll(".cp-col").length, total: v.paged ? v.totalColumns : undefined, continued: s.querySelectorAll(".cp-cont").length }; })()`);
  // collapse the sidebar for more room
  await ob.js(`app.workspace.leftSplit.collapse()`);
  for (const [name, w, h] of [["wide", 1500, 950], ["laptop", 1280, 720], ["tablet-landscape", 1180, 820], ["tablet-portrait", 820, 1180]]) {
    await size(w, h);
    await open("long.cho");
    console.log(name, JSON.stringify(await info()));
    await ob.screenshot(join(out, `${name}-long.png`));
  }
  await size(1500, 950);
  await open("medium.cho");
  console.log("wide-medium", JSON.stringify(await info()));
  await ob.screenshot(join(out, "wide-medium.png"));
  // paged: big font forces sideways pages
  await ob.js(`(async () => { const p = app.plugins.plugins["chordpro-songs"]; p.settings.viewFontSize = 30; await p.saveSettings(); p.refreshViews(); })()`);
  await sleep(500);
  console.log("paged", JSON.stringify(await info()));
  await ob.screenshot(join(out, "paged-1.png"));
  await ob.js(`app.workspace.activeLeaf.view.page(1)`);
  await sleep(900);
  await ob.screenshot(join(out, "paged-2.png"));
  await ob.js(`(async () => { const p = app.plugins.plugins["chordpro-songs"]; p.settings.viewFontSize = 20; await p.saveSettings(); p.refreshViews(); })()`);
  await open("medium.cho", "edit");
  console.log("edit", JSON.stringify(await info()));
  await ob.screenshot(join(out, "edit-columns.png"));
  console.log("errors", ob.errors);
} finally {
  await ob.close();
  rmSync(vault, { recursive: true, force: true });
}
