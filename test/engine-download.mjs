// Engine download inside an isolated Obsidian: export without the engine asks to download it,
// a wrong file is rejected, the right one is installed and used, an installed engine with the
// right sizes but other contents is not run but downloaded again, and the settings tab (declarative
// on Obsidian 1.13+, display() before) can remove and download it.
// The "GitHub release" of the plugin's version is a local HTTP server serving dist/
// (npm run build:wasm first).
// Run: OBSIDIAN_HARNESS_TMP=<dir> node test/engine-download.mjs
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, statSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { launchObsidian } from "./harness.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, "..", "dist");
const engine = JSON.parse(readFileSync(join(here, "..", "wasm", "engine.json"), "utf8"));
const { version } = JSON.parse(readFileSync(join(here, "..", "manifest.json"), "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let corrupt = true, requests = [];
const server = http.createServer((req, res) => {
  requests.push(req.url);
  const f = req.url.split("/").pop();
  if (!req.url.startsWith(`/${version}/`) || !engine.files[f]) { res.writeHead(404).end(); return; }
  const data = readFileSync(join(dist, f));
  if (corrupt && f === "chordpro-lib.tar") data[1000] ^= 1;
  res.writeHead(200, { "content-type": "application/octet-stream", "content-length": data.length }).end(data);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

const vault = mkdtempSync(join(tmpdir(), "cp-engine-"));
mkdirSync(join(vault, "songs"), { recursive: true });
cpSync(join(here, "fixtures", "songs", "amazing-grace.cho"), join(vault, "songs", "amazing-grace.cho"));
const pdir = join(vault, ".obsidian", "plugins", "chordpro-songs");
const ob = await launchObsidian({ vaultDir: vault, pluginId: "chordpro-songs", pluginDir: dist });
let failed = false;
try {
  const setup = () => ob.js(`window.chordproEngineBaseUrl = ${JSON.stringify(base)}; app.plugins.plugins["chordpro-songs"].settings.pdfEngine = "wasm"; app.plugins.plugins["chordpro-songs"].settings.openPdf = false`);
  await setup();
  await ob.js(`app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath("songs/amazing-grace.cho"))`);
  await ob.waitFor(`!!document.querySelector(".cp-chord")`, "song open");
  const exportSong = () => ob.js(`app.commands.executeCommandById("chordpro-songs:export-pdf")`);
  const modalText = () => ob.js(`document.querySelector(".modal-container .modal")?.textContent ?? ""`);
  const clickModal = (label) => ob.js(`[...document.querySelectorAll(".modal-container .modal button")].find((b) => b.textContent === ${JSON.stringify(label)}).click()`);

  // 1. cancel: nothing downloaded, nothing written
  await exportSong();
  await ob.waitFor(async () => (await modalText()).includes("Download the PDF engine?"), "download question");
  assert.match(await modalText(), /\d+ MB/);
  await clickModal("Cancel");
  await sleep(500);
  assert.equal(requests.length, 0, "cancel downloads nothing");
  assert.ok(!existsSync(join(vault, "pdf")), "no PDF");
  console.log("✓ asks before downloading; cancel does nothing");

  // 2. corrupted file: rejected, not saved
  await exportSong();
  await ob.waitFor(async () => (await modalText()).includes("Download the PDF engine?"), "download question");
  await clickModal("Download");
  await ob.waitFor(async () => (await ob.js(`[...document.querySelectorAll(".notice")].map((n) => n.textContent).join("|")`)).includes("checksum mismatch"), "checksum error", 60000);
  assert.ok(!existsSync(join(pdir, "chordpro-lib.tar")), "corrupt file not saved");
  console.log("✓ corrupt download rejected");

  // 3. good download: installed, export works
  corrupt = false;
  await exportSong();
  await ob.waitFor(async () => (await modalText()).includes("Download the PDF engine?"), "download question");
  await clickModal("Download");
  await ob.waitFor(() => existsSync(join(vault, "pdf", "amazing-grace.pdf")), "pdf exported", 120000);
  assert.equal(readFileSync(join(vault, "pdf", "amazing-grace.pdf")).subarray(0, 4).toString(), "%PDF");
  for (const [f, info] of Object.entries(engine.files)) assert.equal(statSync(join(pdir, f)).size, info.size, f);
  assert.ok(requests.every((u) => u.startsWith(`/${version}/`)), "downloads come from the plugin version's release");
  console.log("✓ download verified, installed, PDF exported", requests);

  // 3b. installed file with the right size but other contents (another engine build): not run,
  //     the export asks again, explains why, and the new download replaces it
  const tar = join(pdir, "chordpro-lib.tar");
  const bad = readFileSync(tar); bad[1000] ^= 1; writeFileSync(tar, bad);
  await ob.js(`(async () => { await app.plugins.disablePlugin("chordpro-songs"); await app.plugins.enablePlugin("chordpro-songs"); })()`); // stops the running engine
  await setup();
  rmSync(join(vault, "pdf", "amazing-grace.pdf"));
  const before = requests.length;
  await exportSong();
  await ob.waitFor(async () => (await modalText()).includes("doesn't match this plugin version"), "outdated engine question", 60000);
  await clickModal("Download");
  await ob.waitFor(() => existsSync(join(vault, "pdf", "amazing-grace.pdf")), "pdf exported after re-download", 120000);
  assert.equal(requests.length, before + 2, "both files downloaded again");
  assert.ok(!readFileSync(tar).equals(bad), "outdated file replaced");
  console.log("✓ outdated engine (same size, other hash) not run; downloaded again and used");

  // 4. installed: export doesn't ask again; settings offer "Remove"
  const n = requests.length;
  rmSync(join(vault, "pdf", "amazing-grace.pdf"));
  await exportSong();
  await ob.waitFor(() => existsSync(join(vault, "pdf", "amazing-grace.pdf")), "second export", 60000);
  assert.equal(requests.length, n, "no second download");
  console.log("✓ no second download");

  // 5. the settings tab as Obsidian shows it: from getSettingDefinitions() on 1.13+ (display() is
  // then not called), from display() before. The "Built-in engine" row offers "Remove".
  const TAB = `app.setting.pluginTabs.find((t) => t.id === "chordpro-songs")`;
  const ROWS = ["Open songs in", "Folder for new songs", "Columns", "Chord tones", "German note names", "Reading view text size",
    "Editing text size", "Reading view transpositions", "PDF export", "Built-in engine", "Engine", "ChordPro command", "ChordPro config",
    "PDF folder", "Open PDF after export"];
  const rowNames = () => ob.js(`[...${TAB}.containerEl.querySelectorAll(".setting-item")].map((e) => e.querySelector(".setting-item-name")?.textContent ?? "")`);
  const heading = () => ob.js(`[...${TAB}.containerEl.querySelectorAll(".setting-item-heading")].map((e) => e.textContent).join("|")`);
  const ENGINE_ROW = `[...${TAB}.containerEl.querySelectorAll(".setting-item")].find((e) => e.querySelector(".setting-item-name")?.textContent === "Built-in engine")`;
  const engineRow = () => ob.js(`${ENGINE_ROW}?.textContent ?? ""`);
  const declarative = await ob.js(`Array.isArray(${TAB}.settingItems)`); // Obsidian 1.13+
  await ob.js(`(() => { const t = ${TAB}, d = t.display; window.cpDisplayCalls = 0; t.display = function () { window.cpDisplayCalls++; return d.apply(this, arguments); }; })()`);
  await ob.js(`app.setting.open(); app.setting.openTabById("chordpro-songs"); true`);
  await ob.waitFor(async () => (await engineRow()).includes("is installed"), "settings show installed");
  assert.deepEqual(await rowNames(), ROWS, "all settings shown");
  assert.equal(await heading(), "PDF export");
  assert.equal(await ob.js(`window.cpDisplayCalls`), declarative ? 0 : 1, declarative ? "rendered from getSettingDefinitions()" : "rendered by display()");
  await ob.js(`${ENGINE_ROW}.querySelector("button").click()`);
  await ob.waitFor(() => !existsSync(join(pdir, "zeroperl.wasm")) && !existsSync(join(pdir, "chordpro-lib.tar")), "removed");
  await ob.waitFor(async () => (await engineRow()).includes("Not installed"), "settings show not installed");
  assert.equal(await ob.js(`${ENGINE_ROW}.querySelector("button").textContent`), "Download");
  await ob.js(`${ENGINE_ROW}.querySelector("button").click()`);
  await ob.waitFor(async () => (await engineRow()).includes("is installed"), "settings download the engine", 60000);
  for (const [f, info] of Object.entries(engine.files)) assert.equal(statSync(join(pdir, f)).size, info.size, f);
  console.log(`✓ settings tab (${declarative ? "declarative, Obsidian 1.13+" : "display()"}) removes and downloads the engine`);
  await ob.js(`app.setting.close(); true`);

  // 6. display(), what Obsidian before 1.13 calls: the same rows
  if (declarative) {
    await ob.js(`${TAB}.display(); true`);
    await ob.waitFor(async () => (await engineRow()).includes("is installed"), "display(): engine row");
    assert.deepEqual(await rowNames(), ROWS, "display(): all settings shown");
    assert.equal(await heading(), "PDF export");
    console.log("✓ display() fallback shows the same settings");
  }
  assert.deepEqual(ob.errors.filter((e) => /chordpro|cp-/i.test(e.text ?? "")), []);
  console.log("all engine download tests passed");
} catch (e) {
  failed = true;
  console.error("FAILED:", e.message);
  console.error(JSON.stringify(ob.errors.slice(-5)));
} finally {
  await ob.close();
  server.close();
  rmSync(vault, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
