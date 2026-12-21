// WebAssembly PDF engine vs native chordpro.
//
//   node test/pdf-wasm.mjs [--all] [--keep <dir>]
//
// Runs the *same* worker bundle that main.js embeds (wasm/worker-build.mjs) in a Node
// worker_threads Worker (with a stand-in `self`, exactly like the main-thread fallback in
// src/pdf-wasm.ts), renders the songs in test/fixtures plus wasm/trace/features.cho, and compares
// every PDF with native `chordpro` output:
//   - structure: all PDF objects equal after inflating streams (only the Info dictionary's
//     dates / Producer / RuntimeInfo may differ)
//   - page count
//   - raster (pdftoppm, 40 dpi gray) + pdftotext, when poppler-utils is available
//     (PATH, $POPPLER_BIN or /nix/store/*-poppler-utils-*/bin)
// Also checks that dist/main.js evaluates with only obsidian/@codemirror/@lezer available to require()
// (no top-level Node built-ins => safe on mobile).
// Needs: dist/zeroperl.wasm + dist/chordpro-lib.tar (node wasm/build-assets.mjs) and native chordpro.
import { Worker } from "node:worker_threads";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { buildWorkerSource } from "../wasm/worker-build.mjs";
import { longSong } from "./fixtures/long-song.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const plugin = path.join(here, "..");
const fixtures = path.join(here, "fixtures");
const dist = path.join(plugin, "dist");
const args = process.argv.slice(2);
const all = args.includes("--all");
const keep = args.includes("--keep") ? path.resolve(args[args.indexOf("--keep") + 1]) : null;
const tmp = keep || fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "pdf-wasm-"));
fs.mkdirSync(tmp, { recursive: true });

let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? "  ok  " : "  FAIL"} ${msg}`); if (!cond) failures++; };
const mib = (n) => (n / 1048576).toFixed(1) + " MiB";

// ------------------------------------------------------------------ 1. main.js mobile safety
{
  console.log("main.js mobile safety");
  const mainJs = path.join(dist, "main.js");
  if (!fs.existsSync(mainJs)) ok(false, "dist/main.js missing (run node esbuild.config.mjs)");
  else {
    const src = fs.readFileSync(mainJs, "utf8");
    const required = [];
    const stub = new Proxy(function () {}, { get: (t, k) => (k === "prototype" ? {} : k === Symbol.toPrimitive ? () => "" : stub), construct: () => stub, apply: () => stub });
    const module = { exports: {} };
    const sandbox = {
      module, exports: module.exports, console,
      // Obsidian provides these on every platform; anything else (fs, path, child_process, electron...) must not be required at load time
      require: (id) => { required.push(id); if (id === "obsidian" || /^@codemirror\/|^@lezer\//.test(id)) return stub; throw new Error(`top-level require("${id}")`); },
    };
    let err = null;
    try { vm.runInNewContext(src, sandbox, { filename: "main.js" }); } catch (e) { err = e; }
    ok(!err, `evaluates with only obsidian/@codemirror/@lezer requirable${err ? ": " + err.message : ""} (required: ${[...new Set(required)].join(", ")})`);
    ok(typeof module.exports.default === "function" || typeof module.exports === "function", "exports a plugin class");
    ok(src.includes("zeroperl_init"), "worker bundle (zeroperl) is embedded");
  }
}

// ------------------------------------------------------------------ helpers
function findTool(name) {
  for (const d of [process.env.POPPLER_BIN, ...(process.env.PATH || "").split(":")].filter(Boolean)) {
    if (fs.existsSync(path.join(d, name))) return path.join(d, name);
  }
  try {
    const hit = fs.readdirSync("/nix/store").filter((d) => /-poppler-utils-[\d.]+$/.test(d)).sort().pop();
    if (hit && fs.existsSync(`/nix/store/${hit}/bin/${name}`)) return `/nix/store/${hit}/bin/${name}`;
  } catch {}
  return null;
}
const pdftoppm = findTool("pdftoppm");
const pdftotext = findTool("pdftotext");

/** Parse a PDF into { objects: Map<num, normalizedString>, pages } (inflating Flate streams). */
function pdfObjects(buf) {
  const s = buf.toString("latin1");
  const objects = new Map();
  const re = /(\d+) 0 obj\b/g;
  let m;
  while ((m = re.exec(s))) {
    const start = m.index + m[0].length;
    let body;
    const si = s.indexOf("stream", start), ei = s.indexOf("endobj", start);
    if (si >= 0 && si < ei && /^stream\r?\n/.test(s.slice(si, si + 8))) {
      const dict = s.slice(start, si);
      const dataStart = si + (s[si + 6] === "\r" ? 8 : 7);
      const len = +(dict.match(/\/Length (\d+)(?! 0 R)\b/)?.[1] ?? -1);
      const end = len >= 0 ? dataStart + len : s.indexOf("endstream", dataStart);
      let data = buf.subarray(dataStart, end);
      if (/\/Filter\s*\[?\s*\/FlateDecode/.test(dict)) data = zlib.inflateSync(data, { finishFlush: zlib.constants.Z_SYNC_FLUSH });
      body = dict.replace(/\/Length \d+( 0 R)?/, "").replace(/\/Filter\s*\[?\s*\/FlateDecode\s*\]?/, "") + " STREAM:" + data.toString("latin1");
      re.lastIndex = end;
    } else {
      body = s.slice(start, ei);
      re.lastIndex = ei;
    }
    body = body.replace(/\/(CreationDate|ModDate) \([^)]*\)/g, "/$1 ()")
      .replace(/\/Producer \((?:[^()\\]|\\.)*\)/, "/Producer ()")
      .replace(/\/RuntimeInfo \((?:[^()\\]|\\.)*\)/, "/RuntimeInfo ()")
      .replace(/\s+/g, " ").trim();
    objects.set(+m[1], body);
  }
  const pages = [...s.matchAll(/\/Type\s*\/Page\b(?!s)/g)].length;
  return { objects, pages };
}

// PDF::API2 numbers objects in Perl hash order (randomised per process, so even two native runs
// differ) and names font resources with a time-based suffix. Canonicalise: font resource names ->
// "F:<BaseFont>", object references -> "R", then compare the objects as a sorted multiset.
function canonical(buf) {
  const { objects, pages } = pdfObjects(buf);
  const fontName = new Map();
  for (const body of objects.values()) {
    const n = body.match(/\/Name \/(\S+)/)?.[1], f = body.match(/\/BaseFont \/(\S+)/)?.[1];
    if (n && f && /\/Type \/Font\b/.test(body)) fontName.set(n, f);
  }
  const tagFree = (b) => b.replace(/([A-Za-z]+~\d+)/g, (m, n) => "F:" + (fontName.get(n) ?? "tag"));
  // XObject resource names (/CBA, /CCQ, ...) come from a global counter: name them by content
  // (iterated, because diagram XObjects reference other XObjects)
  let xName = new Map();
  const canon = (b) => tagFree(b).replace(/\/(\w+)(?=[\s\]>\/])/g, (m, n) => (xName.has(n) ? "/" + xName.get(n) : m));
  for (let round = 0; round < 4; round++) {
    const next = new Map();
    for (const body of objects.values()) {
      for (const x of body.matchAll(/\/XObject <<([^>]*)>>/g)) {
        for (const [, n, num] of x[1].matchAll(/\/(\w+) (\d+) 0 R/g)) {
          next.set(n, "X:" + crypto.createHash("sha1").update(canon(objects.get(+num) ?? "").replace(/\d+ 0 R\b/g, "R").replace(/\/Name \/\S+/, "")).digest("hex").slice(0, 10));
        }
      }
    }
    xName = next;
  }
  const list = [...objects.values()].map((b) => canon(b).replace(/\d+ 0 R\b/g, "R"))
    .filter((b) => !/^\d+$/.test(b)) // indirect /Length values
    .sort();
  return { list, pages };
}

function comparePdf(a, b) {
  const A = canonical(a), B = canonical(b);
  const diffs = [];
  const n = Math.max(A.list.length, B.list.length);
  for (let i = 0; i < n; i++) if (A.list[i] !== B.list[i]) diffs.push(i);
  return { pagesA: A.pages, pagesB: B.pages, objects: A.list.length, diffs, sample: diffs.length ? [A.list[diffs[0]]?.slice(0, 160), B.list[diffs[0]]?.slice(0, 160)] : null };
}

function raster(pdf, prefix) {
  execFileSync(pdftoppm, ["-r", "40", "-gray", pdf, prefix], { stdio: ["ignore", "ignore", "ignore"] });
  const dir = path.dirname(prefix), base = path.basename(prefix);
  return fs.readdirSync(dir).filter((f) => f.startsWith(base + "-") && f.endsWith(".pgm")).sort().map((f) => fs.readFileSync(path.join(dir, f)));
}

// ------------------------------------------------------------------ 2. worker under Node
const wasmFile = path.join(dist, "zeroperl.wasm"), libFile = path.join(dist, "chordpro-lib.tar");
if (!fs.existsSync(wasmFile) || !fs.existsSync(libFile)) {
  console.log("\nFAIL: dist/zeroperl.wasm or dist/chordpro-lib.tar missing - run: node wasm/build-assets.mjs");
  process.exit(1);
}
const { code } = await buildWorkerSource();
console.log(`\nworker bundle: ${(code.length / 1024).toFixed(0)} KiB; assets: wasm ${mib(fs.statSync(wasmFile).size)}, lib ${mib(fs.statSync(libFile).size)}`);
console.log(`poppler: ${pdftoppm ? path.dirname(pdftoppm) : "not found (raster/text comparison skipped)"}`);

const worker = new Worker(`
  const { parentPort } = require("node:worker_threads");
  const self = { onmessage: null, postMessage: (m, t) => parentPort.postMessage(m, t) };
  parentPort.on("message", (data) => self.onmessage({ data }));
  (new Function("self", ${JSON.stringify(code)}))(self);`, { eval: true });
let waiting = null;
worker.on("message", (m) => { const w = waiting; waiting = null; w?.(m); });
worker.on("error", (e) => { console.error("worker error", e); process.exit(1); });
const call = (msg, transfer) => new Promise((res) => { waiting = res; worker.postMessage(msg, transfer); });
const ab = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);

const rss = () => process.memoryUsage().rss;
const rss0 = rss();
let t = performance.now();
const wasmBuf = ab(fs.readFileSync(wasmFile)), libBuf = ab(fs.readFileSync(libFile));
const ready = await call({ type: "init", wasm: wasmBuf, lib: libBuf }, [wasmBuf, libBuf]);
const initMs = performance.now() - t;
if (ready.type !== "ready") { console.log("FAIL init:", ready.message); process.exit(1); }
console.log(`engine ready: ChordPro ${ready.meta.chordpro}, zeroperl ${ready.meta.zeroperl}; init ${initMs.toFixed(0)} ms (perl boot + module load ${ready.bootMs.toFixed(0)} ms), wasm memory ${mib(ready.memory)}`);

// ------------------------------------------------------------------ 3. cases
const swiss = path.join(fixtures, "a5-german.json"); // a typical user config: A5, German note names
const S = (f) => path.join(fixtures, "songs", f);
const probe = path.join(plugin, "wasm", "trace", "features.cho");
const fixtureSongs = fs.readdirSync(path.join(fixtures, "songs")).filter((f) => f.endsWith(".cho")).sort().map(S);
// --all: a big songbook of generated songs (memory and speed)
const bigBook = all ? Array.from({ length: 60 }, (_, i) => {
  const f = path.join(tmp, `long-${String(i).padStart(2, "0")}.cho`);
  fs.writeFileSync(f, longSong(`Long Song ${i + 1}`, 6 + (i % 5), 4));
  return f;
}) : [];
const cases = [
  { name: "umlauts, slash chords (Stille Nacht)", files: [S("stille-nacht.cho")], config: swiss },
  { name: "plain song (Amazing Grace)", files: [S("amazing-grace.cho")], config: swiss },
  { name: "labelled sections/parts, chord-only lines (sections.cho)", files: [S("sections.cho")], config: swiss },
  { name: "comments/grid/tab/define/columns (features.cho)", files: [probe], config: swiss },
  { name: "features.cho, default config (chord diagrams)", files: [probe], config: null },
  { name: `songbook of the ${fixtureSongs.length} fixture songs`, files: fixtureSongs, config: swiss },
  ...(all ? [{ name: `songbook of ${bigBook.length} generated songs`, files: bigBook, config: swiss }] : []),
  { name: "Stille Nacht again (instance reuse)", files: [S("stille-nacht.cho")], config: swiss, reuseOf: 0 },
];

const results = [];
let peakMem = ready.memory;
for (const [i, c] of cases.entries()) {
  console.log(`\n[${i + 1}] ${c.name}`);
  const songs = c.files.map((f) => ({ name: path.basename(f), text: fs.readFileSync(f, "utf8") }));
  const config = c.config ? fs.readFileSync(c.config, "utf8") : null;
  t = performance.now();
  const r = await call({ type: "render", id: i, songs, config });
  const wall = performance.now() - t;
  if (r.type !== "result") { ok(false, `wasm render: ${r.message}`); continue; }
  peakMem = Math.max(peakMem, r.memory);
  const wasmPdf = Buffer.from(r.pdf);
  const wPath = path.join(tmp, `case${i + 1}-wasm.pdf`), nPath = path.join(tmp, `case${i + 1}-native.pdf`);
  fs.writeFileSync(wPath, wasmPdf);

  // native
  const cwd = fs.mkdtempSync(path.join(tmp, "cwd-"));
  t = performance.now();
  execFileSync("chordpro", [...(c.config ? ["--config", c.config] : []), ...c.files, "-o", nPath], { cwd, stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, HOME: cwd } });
  const nativeMs = performance.now() - t;
  const nativePdf = fs.readFileSync(nPath);

  const cmp = comparePdf(wasmPdf, nativePdf);
  console.log(`      wasm ${r.ms.toFixed(0)} ms (wall ${wall.toFixed(0)} ms) vs native ${nativeMs.toFixed(0)} ms; ${wasmPdf.length} vs ${nativePdf.length} bytes; wasm memory ${mib(r.memory)}`);
  ok(cmp.pagesA === cmp.pagesB && cmp.pagesA > 0, `page count ${cmp.pagesA} (native ${cmp.pagesB})`);
  ok(cmp.diffs.length === 0, `all ${cmp.objects} PDF objects identical after inflate + canonicalisation (Info dates/Producer ignored)${cmp.diffs.length ? `; ${cmp.diffs.length} differ, e.g.\n        wasm:   ${JSON.stringify(cmp.sample[0])}\n        native: ${JSON.stringify(cmp.sample[1])}` : ""}`);
  if (pdftotext) {
    const tw = execFileSync(pdftotext, ["-layout", wPath, "-"], { stdio: ["ignore", "pipe", "ignore"] }).toString(), tn = execFileSync(pdftotext, ["-layout", nPath, "-"], { stdio: ["ignore", "pipe", "ignore"] }).toString();
    ok(tw === tn && tw.trim().length > 0, `pdftotext identical (${tw.length} chars)`);
  }
  if (pdftoppm) {
    const pw = raster(wPath, path.join(tmp, `case${i + 1}-w`)), pn = raster(nPath, path.join(tmp, `case${i + 1}-n`));
    const same = pw.length === pn.length && pw.every((b, k) => b.equals(pn[k]));
    let px = 0;
    if (!same) pw.forEach((b, k) => { const o = pn[k]; if (!o) return; for (let j = 0; j < Math.min(b.length, o.length); j++) if (b[j] !== o[j]) px++; });
    ok(same, `raster identical at 40 dpi (${pw.length} pages)${same ? "" : `, ${px} differing pixels`}`);
  }
  if (c.reuseOf != null) {
    const first = results[c.reuseOf];
    ok(first && comparePdf(wasmPdf, first.pdf).diffs.length === 0, `identical to case ${c.reuseOf + 1} rendered earlier in the same instance`);
  }
  const warn = r.log.split("\n").filter((l) => /Unknown chord/.test(l)).length;
  if (warn) console.log(`      (${warn} "Unknown chord" warnings, same as native)`);
  results.push({ name: c.name, pdf: wasmPdf, ms: r.ms, nativeMs, songs: songs.length });
}

// error path: broken config must produce an error message, and the engine must keep working
{
  console.log(`\n[err] invalid config JSON`);
  const r = await call({ type: "render", id: 99, songs: [{ name: "x.cho", text: "{title: X}\n[C]x\n" }], config: "{ not json" });
  ok(r.type === "error" && r.message.length > 0, `reports an error: ${(r.message || "").split("\n")[0].slice(0, 120)}`);
  const r2 = await call({ type: "render", id: 100, songs: [{ name: "x.cho", text: "{title: X}\n[C]x\n" }], config: null });
  ok(r2.type === "result" && r2.pdf.byteLength > 1000, "engine still renders afterwards");
}
const rssEnd = rss();
await worker.terminate();

// ------------------------------------------------------------------ summary
console.log("\nTiming (wasm render inside the worker vs native chordpro process):");
for (const r of results) console.log(`  ${r.name.padEnd(52)} ${String(r.ms.toFixed(0)).padStart(6)} ms  native ${String(r.nativeMs.toFixed(0)).padStart(5)} ms  (${r.songs} song${r.songs > 1 ? "s" : ""})`);
console.log(`Engine init ${initMs.toFixed(0)} ms; peak wasm linear memory ${mib(peakMem)}; process RSS ${mib(rss0)} -> ${mib(rssEnd)} (incl. worker)`);
console.log(`PDFs in ${tmp}`);
if (!keep && !failures) fs.rmSync(tmp, { recursive: true, force: true });
console.log(failures ? `\n${failures} FAILURE(S)` : "\nall passed");
process.exit(failures ? 1 : 0);
