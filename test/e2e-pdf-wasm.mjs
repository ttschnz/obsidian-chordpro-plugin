// End-to-end: PDF export with the WebAssembly engine inside a real, isolated Obsidian
// (test/harness.mjs), on desktop and with mobile emulation ('phone').
//
//   OBSIDIAN_HARNESS_TMP=<scratch dir> node test/e2e-pdf-wasm.mjs [--shots <dir>]
//
// Needs dist/main.js (node esbuild.config.mjs) and dist/zeroperl.wasm + dist/chordpro-lib.tar
// (node wasm/build-assets.mjs). Uses temporary vaults only.
// (a vault without the engine: see test/engine-download.mjs)
// Checks: a 3-song songbook; PDF written into the vault, page count
// equal to native chordpro (if installed), main thread not blocked while rendering, no errors.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { launchObsidian } from "./harness.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const plugin = path.join(here, "..");
const fixtures = path.join(here, "fixtures");
const dist = path.join(plugin, "dist");
const args = process.argv.slice(2);
const shots = args.includes("--shots") ? path.resolve(args[args.indexOf("--shots") + 1]) : null;
const tmpRoot = process.env.OBSIDIAN_HARNESS_TMP || os.tmpdir();
const ASSETS = ["zeroperl.wasm", "chordpro-lib.tar"];
for (const f of ["main.js", ...ASSETS]) {
  if (!fs.existsSync(path.join(dist, f))) { console.error(`dist/${f} missing (node wasm/build-assets.mjs && node esbuild.config.mjs)`); process.exit(1); }
}

const SONGS = ["stille-nacht.cho", "amazing-grace.cho", "sections.cho"];
const pages = (buf) => [...buf.toString("latin1").matchAll(/\/Type\s*\/Page\b(?!s)/g)].length;

let nativePages = null;
try {
  const out = path.join(fs.mkdtempSync(path.join(tmpRoot, "native-")), "book.pdf");
  execFileSync("chordpro", ["--config", path.join(fixtures, "a5-german.json"), ...SONGS.map((s) => path.join(fixtures, "songs", s)), "-o", out], { stdio: "ignore" });
  nativePages = pages(fs.readFileSync(out));
} catch { console.log("(native chordpro unavailable: page count not compared)"); }

function makeVault({ engine, withAssets }) {
  const vault = fs.mkdtempSync(path.join(tmpRoot, "pdf-vault-"));
  fs.mkdirSync(path.join(vault, "songs"), { recursive: true });
  fs.copyFileSync(path.join(fixtures, "a5-german.json"), path.join(vault, "a5-german.json"));
  for (const s of SONGS) fs.copyFileSync(path.join(fixtures, "songs", s), path.join(vault, "songs", s));
  const pdir = path.join(vault, ".obsidian", "plugins", "chordpro-songs");
  fs.mkdirSync(pdir, { recursive: true });
  if (withAssets) for (const f of ASSETS) fs.copyFileSync(path.join(dist, f), path.join(pdir, f));
  fs.writeFileSync(path.join(pdir, "data.json"), JSON.stringify({ songsFolder: "songs", configPath: "a5-german.json", pdfFolder: "pdf", openPdf: true, pdfEngine: engine }));
  return vault;
}

let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? "  ok  " : "  FAIL"} ${msg}`); if (!cond) failures++; };

// Export through the plugin's own entry point (same as the folder context-menu "Export songs as
// PDF songbook"), while a 16 ms interval on the main thread records the longest stall.
const EXPORT = (name) => `(async () => {
  const p = app.plugins.plugins["chordpro-songs"];
  const files = ${JSON.stringify(SONGS.map((s) => "songs/" + path.basename(s)))}.map((f) => app.vault.getAbstractFileByPath(f));
  let last = performance.now(), maxGap = 0, notices = [];
  const iv = setInterval(() => { const t = performance.now(); maxGap = Math.max(maxGap, t - last); last = t; }, 16);
  const mo = new MutationObserver(() => document.querySelectorAll(".notice").forEach((n) => { if (!notices.includes(n.textContent)) notices.push(n.textContent); }));
  mo.observe(document.body, { childList: true, subtree: true, characterData: true });
  const t0 = performance.now();
  await p.pdf(files, ${JSON.stringify(name)});
  const ms = performance.now() - t0;
  clearInterval(iv); mo.disconnect();
  const f = app.vault.getAbstractFileByPath("pdf/${name}.pdf");
  return { ms, maxGap, notices, exists: !!f, size: f?.stat?.size ?? 0,
    openLeaf: app.workspace.getLeavesOfType("pdf").some((l) => l.view.file?.path === "pdf/${name}.pdf"),
    isMobile: app.isMobile };
})()`;

async function run(label, { mobile, engine, withAssets = true, expectOk = true, producer = "wasi" }) {
  console.log(`\n${label}`);
  const vault = makeVault({ engine, withAssets });
  const ob = await launchObsidian({ vaultDir: vault, pluginId: "chordpro-songs", pluginDir: dist, mobile, tmpRoot: path.join(tmpRoot, "harness") });
  try {
    const engineSetting = await ob.js(`app.plugins.plugins["chordpro-songs"].settings.pdfEngine`);
    ok(engineSetting === engine, `pdfEngine setting = ${engineSetting}`);
    const first = await ob.js(EXPORT("book"));
    if (shots) await ob.screenshot(path.join(shots, `${label.replace(/\W+/g, "-")}.png`));
    const file = path.join(vault, "pdf", "book.pdf");
    if (expectOk) {
      ok(first.exists && fs.existsSync(file), `pdf/book.pdf written (${first.size} bytes) in ${first.ms.toFixed(0)} ms (isMobile=${first.isMobile})`);
      const buf = fs.existsSync(file) ? fs.readFileSync(file) : Buffer.alloc(0);
      const prod = buf.toString("latin1").match(/PDF::API2 [\d.]+ \\\((\w+)\\\)/)?.[1];
      ok(buf.subarray(0, 5).toString() === "%PDF-" && prod === producer, `PDF produced by the ${producer === "wasi" ? "wasm" : "native"} engine (Producer: PDF::API2 (${prod}))`);
      if (nativePages != null) ok(pages(buf) === nativePages, `page count ${pages(buf)} = native ${nativePages}`);
      ok(first.notices.some((n) => /Rendering PDF…/.test(n)), `"Rendering PDF…" notice shown (${first.notices.map((n) => JSON.stringify(n.slice(0, 50))).join(", ")})`);
      ok(first.maxGap < 1000, `main thread not frozen while rendering: longest stall ${first.maxGap.toFixed(0)} ms`);
      ok(first.openLeaf, "PDF opened in a tab");
      // second export reuses the running engine
      const second = await ob.js(EXPORT("book2"));
      ok(second.exists, `second export (engine reused) in ${second.ms.toFixed(0)} ms, longest stall ${second.maxGap.toFixed(0)} ms`);
    } else {
      ok(!first.exists, "no PDF written");
      ok(first.notices.some((n) => /PDF export failed/.test(n) && /missing/i.test(n)), `clear notice: ${JSON.stringify(first.notices.find((n) => /failed/.test(n))?.slice(0, 160))}`);
    }
    const errs = ob.errors.filter((e) => /chordpro|zeroperl|worker|wasm/i.test(e.text || ""));
    ok(errs.length === 0, `no plugin errors in console${errs.length ? ": " + errs.map((e) => e.text).join(" | ").slice(0, 400) : ""}`);
  } catch (e) {
    ok(false, e.message);
  } finally {
    await ob.close();
    fs.rmSync(vault, { recursive: true, force: true });
  }
}

await run("desktop, pdfEngine=wasm", { mobile: false, engine: "wasm" });
await run("mobile emulation (phone), pdfEngine=wasm", { mobile: "phone", engine: "wasm" });
// Mobile *emulation* still runs in Electron (Platform.isDesktopApp stays true, Node is there), so
// "auto" legitimately picks native chordpro when it is installed; on a real phone it is wasm.
await run("mobile emulation (phone), pdfEngine=auto", { mobile: "phone", engine: "auto", producer: nativePages != null ? process.platform : "wasi" });

console.log(failures ? `\n${failures} FAILURE(S)` : "\nall passed");
process.exit(failures ? 1 : 0);
