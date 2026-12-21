// Main-thread side of the WebAssembly PDF engine: loads the assets from the plugin folder
// through the vault adapter (works on mobile), runs ChordPro in a Web Worker created from a
// Blob URL and keeps that worker (with its initialised Perl interpreter) alive between exports.
import { normalizePath, requestUrl } from "obsidian";
import WORKER_SOURCE from "virtual:chordpro-pdf-worker";
import ENGINE from "../wasm/engine.json";

export const WASM_ASSETS = { wasm: "zeroperl.wasm", lib: "chordpro-lib.tar" };
// Obsidian installs only main.js, manifest.json and styles.css from a plugin release. The engine
// files are attached to the same GitHub release, and the plugin downloads them once, after the user
// agrees, from the release of its own version. wasm/engine.json (bundled into main.js) holds their
// sizes and SHA-256 hashes: downloads are checked before they are saved, and the installed files
// each time the engine starts, so a plugin version only ever runs the engine it was released with.
export const ENGINE_REPO = "ttschnz/obsidian-chordpro-plugin";
export const ENGINE_INFO = ENGINE;
// (tests point `window.chordproEngineBaseUrl` at a local server)
export const engineUrl = (plugin, file) =>
  `${window.chordproEngineBaseUrl || `https://github.com/${ENGINE_REPO}/releases/download`}/${plugin.manifest.version}/${file}`;
const sha256 = async (data) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", data))].map((b) => b.toString(16).padStart(2, "0")).join("");
export const engineDownloadSize = () => Object.values(ENGINE.files).reduce((n, f) => n + f.size, 0);
const IDLE_MS = 5 * 60 * 1000; // terminate the worker (frees ~100-150 MB) after 5 idle minutes
// wasm memory never shrinks: after a big songbook (82 songs -> ~190 MiB) start fresh next time
const MAX_KEEP_MEMORY = 128 * 1048576;

export function pluginDir(plugin) {
  return normalizePath(plugin.manifest?.dir || `${plugin.app.vault.configDir}/plugins/${plugin.manifest?.id || "chordpro-songs"}`);
}
const assetPath = (plugin, f) => normalizePath(`${pluginDir(plugin)}/${f}`);

/**
 * Resolves to [] when the engine files are there with the right sizes, else the vault paths that are
 * missing or outdated. Cheap (no reading); the hashes are checked when the engine starts.
 */
export async function missingWasmAssets(plugin) {
  const adapter = plugin.app.vault.adapter;
  const missing = [];
  for (const [f, info] of Object.entries(ENGINE.files)) {
    const p = assetPath(plugin, f);
    const st = await adapter.stat(p).catch(() => null);
    if (!st || st.size !== info.size) missing.push(p);
  }
  return missing;
}

/**
 * Download the engine files into the plugin folder. Each file is checked (size and SHA-256)
 * before it is written. `progress(i, n, file)` is called before each download.
 */
export async function downloadEngine(plugin, progress) {
  disposeWasmEngine();
  const adapter = plugin.app.vault.adapter;
  const dir = pluginDir(plugin);
  if (!(await adapter.exists(dir))) await adapter.mkdir(dir);
  const entries = Object.entries(ENGINE.files);
  for (const [i, [file, info]] of entries.entries()) {
    progress?.(i, entries.length, file);
    const res = await requestUrl({ url: engineUrl(plugin, file), method: "GET" });
    const data = res.arrayBuffer;
    if (data.byteLength !== info.size) throw new Error(`${file}: expected ${info.size} bytes, got ${data.byteLength}`);
    if ((await sha256(data)) !== info.sha256) throw new Error(`${file}: checksum mismatch, not saved`);
    await adapter.writeBinary(assetPath(plugin, file), data);
  }
}

/** Delete the engine files from the plugin folder. */
export async function removeEngine(plugin) {
  disposeWasmEngine();
  const adapter = plugin.app.vault.adapter;
  for (const file of Object.keys(ENGINE.files)) {
    const p = assetPath(plugin, file);
    if (await adapter.exists(p)) await adapter.remove(p);
  }
}

let client = null;

/**
 * Render songs with the wasm engine.
 * @param {*} plugin
 * @param {{name: string, text: string}[]} songs
 * @param {string|null} config  ChordPro config JSON text
 * @returns {Promise<{ pdf: ArrayBuffer, log: string, ms: number, firstRun: boolean }>}
 */
export async function renderPdfWasm(plugin, songs, config) {
  const firstRun = !client;
  if (!client) {
    client = new WorkerClient(plugin);
    plugin.register?.(() => disposeWasmEngine());
  }
  const c = client;
  try {
    await c.ready;
  } catch (e) {
    if (client === c) disposeWasmEngine();
    throw e;
  }
  const r = await c.render(songs, config);
  if (r.memory > MAX_KEEP_MEMORY && client === c) disposeWasmEngine();
  return { ...r, firstRun };
}

export function wasmEngineLoaded() { return !!client; }

export function disposeWasmEngine() {
  const c = client;
  client = null;
  c?.terminate();
}

class WorkerClient {
  constructor(plugin) {
    this.pending = new Map();
    this.nextId = 1;
    this.ready = this.start(plugin);
    this.ready.catch(() => {});
  }

  async start(plugin) {
    const adapter = plugin.app.vault.adapter;
    const missing = await missingWasmAssets(plugin);
    if (missing.length) {
      const e = new Error(`The PDF engine is not installed (missing or outdated: ${missing.map((m) => m.split("/").pop()).join(", ")}).`);
      e.missingAssets = true;
      throw e;
    }
    const [wasm, lib] = await Promise.all([
      adapter.readBinary(assetPath(plugin, WASM_ASSETS.wasm)),
      adapter.readBinary(assetPath(plugin, WASM_ASSETS.lib)),
    ]);
    // Same sizes but other contents (another engine build, a damaged file): don't run it. The files
    // are left alone (the folder may be synced to other devices); a new download overwrites them.
    const outdated = [];
    for (const [file, data] of [[WASM_ASSETS.wasm, wasm], [WASM_ASSETS.lib, lib]]) {
      if ((await sha256(data)) !== ENGINE.files[file].sha256) outdated.push(file);
    }
    if (outdated.length) {
      const e = new Error(`The installed PDF engine doesn't match this plugin version (${outdated.join(", ")}).`);
      e.outdatedAssets = true;
      throw e;
    }
    this.worker = spawnWorker();
    let onReady;
    const readyMsg = new Promise((resolve, reject) => { onReady = { resolve, reject }; });
    this.worker.onmessage = (ev) => {
      const m = ev.data || {};
      if (m.type === "ready") onReady.resolve(m);
      else if (m.type === "error" && m.id == null) onReady.reject(new Error(m.message));
      else if (m.id != null && this.pending.has(m.id)) {
        const p = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.type === "result") p.resolve({ pdf: m.pdf, log: m.log || "", ms: m.ms, memory: m.memory || 0 });
        else p.reject(new Error(m.message));
      }
    };
    this.worker.onerror = (ev) => {
      const err = new Error("PDF worker failed: " + (ev?.message || "unknown error"));
      ev?.preventDefault?.();
      onReady.reject(err);
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
      if (client === this) client = null;
      this.terminate();
    };
    this.worker.postMessage({ type: "init", wasm, lib }, [wasm, lib]);
    this.meta = await readyMsg;
    this.touch();
    return this.meta;
  }

  render(songs, config) {
    const id = this.nextId++;
    this.touch();
    return new Promise((resolve, reject) => {
      if (!this.worker) return reject(new Error("PDF worker is not running"));
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ type: "render", id, songs, config });
    }).finally(() => this.touch());
  }

  touch() {
    window.clearTimeout(this.idle);
    this.idle = window.setTimeout(() => { if (!this.pending.size && client === this) disposeWasmEngine(); }, IDLE_MS);
  }

  terminate() {
    window.clearTimeout(this.idle);
    try { this.worker?.terminate(); } catch { /* already terminated */ }
    this.worker = null;
  }
}

// The worker runs from a Blob URL (no extra file in the plugin folder).
function spawnWorker() {
  const url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: "text/javascript" }));
  try {
    return new Worker(url, { name: "chordpro-pdf" });
  } catch (e) {
    throw new Error(`This device can't start the PDF worker: ${e?.message || e}`);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
}
