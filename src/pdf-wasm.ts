// Main-thread side of the WebAssembly PDF engine: loads the assets from the plugin folder
// through the vault adapter (works on mobile), runs ChordPro in a Web Worker created from a
// Blob URL and keeps that worker (with its initialised Perl interpreter) alive between exports.
import { normalizePath, requestUrl } from "obsidian";
import type { Plugin } from "obsidian";
import WORKER_SOURCE from "virtual:chordpro-pdf-worker";
import ENGINE from "../wasm/engine.json";
import { parseResponse } from "./pdf-protocol.ts";
import type { InitRequest, ReadyResponse, RenderRequest, SongSource } from "./pdf-protocol.ts";
import { errorMessage } from "./util.ts";

/** wasm/engine.json: the engine release and its files. */
export interface EngineInfo {
  chordpro: string;
  zeroperl: string;
  files: Record<string, { size: number; sha256: string }>;
}

/** A PDF rendered by the worker. */
export interface WorkerRenderResult {
  pdf: ArrayBuffer;
  log: string;
  ms: number;
  /** wasm memory of the engine afterwards, in bytes */
  memory: number;
}

export interface WasmRenderResult extends WorkerRenderResult {
  /** the engine had to be started for this render */
  firstRun: boolean;
}

export const WASM_ASSETS = { wasm: "zeroperl.wasm", lib: "chordpro-lib.tar" };
// Obsidian installs only main.js, manifest.json and styles.css from a plugin release. The engine
// files are attached to the same GitHub release, and the plugin downloads them once, after the user
// agrees, from the release of its own version. wasm/engine.json (bundled into main.js) holds their
// sizes and SHA-256 hashes: downloads are checked before they are saved, and the installed files
// each time the engine starts, so a plugin version only ever runs the engine it was released with.
export const ENGINE_REPO = "ttschnz/obsidian-chordpro-plugin";
export const ENGINE_INFO: EngineInfo = ENGINE;
// (tests point `window.chordproEngineBaseUrl` at a local server)
export const engineUrl = (plugin: Plugin, file: string): string =>
  `${window.chordproEngineBaseUrl || `https://github.com/${ENGINE_REPO}/releases/download`}/${plugin.manifest.version}/${file}`;
const sha256 = async (data: ArrayBuffer): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", data))].map((b) => b.toString(16).padStart(2, "0")).join("");
export const engineDownloadSize = (): number => Object.values(ENGINE_INFO.files).reduce((n, f) => n + f.size, 0);
const IDLE_MS = 5 * 60 * 1000; // terminate the worker (frees ~100-150 MB) after 5 idle minutes
// wasm memory never shrinks: after a big songbook (82 songs -> ~190 MiB) start fresh next time
const MAX_KEEP_MEMORY = 128 * 1048576;

export function pluginDir(plugin: Plugin): string {
  return normalizePath(plugin.manifest.dir || `${plugin.app.vault.configDir}/plugins/${plugin.manifest.id || "chordpro-songs"}`);
}
const assetPath = (plugin: Plugin, f: string) => normalizePath(`${pluginDir(plugin)}/${f}`);

/**
 * Resolves to [] when the engine files are there with the right sizes, else the vault paths that are
 * missing or outdated. Cheap (no reading); the hashes are checked when the engine starts.
 */
export async function missingWasmAssets(plugin: Plugin): Promise<string[]> {
  const adapter = plugin.app.vault.adapter;
  const missing: string[] = [];
  for (const [f, info] of Object.entries(ENGINE_INFO.files)) {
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
export async function downloadEngine(plugin: Plugin, progress?: (i: number, n: number, file: string) => void): Promise<void> {
  disposeWasmEngine();
  const adapter = plugin.app.vault.adapter;
  const dir = pluginDir(plugin);
  if (!(await adapter.exists(dir))) await adapter.mkdir(dir);
  const entries = Object.entries(ENGINE_INFO.files);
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
export async function removeEngine(plugin: Plugin): Promise<void> {
  disposeWasmEngine();
  const adapter = plugin.app.vault.adapter;
  for (const file of Object.keys(ENGINE_INFO.files)) {
    const p = assetPath(plugin, file);
    if (await adapter.exists(p)) await adapter.remove(p);
  }
}

let client: WorkerClient | null = null;

/**
 * Render songs with the wasm engine.
 * @param songs   file name and text of each song, in songbook order
 * @param config  ChordPro config JSON text
 */
export async function renderPdfWasm(plugin: Plugin, songs: SongSource[], config: string | null): Promise<WasmRenderResult> {
  const firstRun = !client;
  if (!client) {
    client = new WorkerClient(plugin);
    plugin.register(() => disposeWasmEngine());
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

export function wasmEngineLoaded(): boolean { return !!client; }

export function disposeWasmEngine(): void {
  const c = client;
  client = null;
  c?.terminate();
}

/** The engine files are not installed. */
class EngineMissingError extends Error {
  readonly missingAssets = true;
}

/** The installed engine files have the right sizes but not the contents this plugin version expects. */
export class EngineOutdatedError extends Error {
  readonly outdatedAssets = true;
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: Error) => void;
}

function defer<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => {};
  let reject: (reason: Error) => void = () => {};
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

class WorkerClient {
  pending = new Map<number, Omit<Deferred<WorkerRenderResult>, "promise">>();
  nextId = 1;
  ready: Promise<ReadyResponse>;
  worker: Worker | null = null;
  meta: ReadyResponse | null = null;
  idle: number | undefined;

  constructor(plugin: Plugin) {
    this.ready = this.start(plugin);
    this.ready.catch(() => {});
  }

  async start(plugin: Plugin): Promise<ReadyResponse> {
    const adapter = plugin.app.vault.adapter;
    const missing = await missingWasmAssets(plugin);
    if (missing.length) {
      throw new EngineMissingError(`The PDF engine is not installed (missing or outdated: ${missing.map((m) => m.split("/").pop()).join(", ")}).`);
    }
    const [wasm, lib] = await Promise.all([
      adapter.readBinary(assetPath(plugin, WASM_ASSETS.wasm)),
      adapter.readBinary(assetPath(plugin, WASM_ASSETS.lib)),
    ]);
    // Same sizes but other contents (another engine build, a damaged file): don't run it. The files
    // are left alone (the folder may be synced to other devices); a new download overwrites them.
    const outdated: string[] = [];
    for (const [file, data] of [[WASM_ASSETS.wasm, wasm], [WASM_ASSETS.lib, lib]] as const) {
      if ((await sha256(data)) !== ENGINE_INFO.files[file]?.sha256) outdated.push(file);
    }
    if (outdated.length) throw new EngineOutdatedError(`The installed PDF engine doesn't match this plugin version (${outdated.join(", ")}).`);
    const worker = spawnWorker();
    this.worker = worker;
    const onReady = defer<ReadyResponse>();
    worker.onmessage = (ev: MessageEvent) => {
      const m = parseResponse(ev.data);
      if (!m) return;
      if (m.type === "ready") onReady.resolve(m);
      else if (m.type === "error" && m.id === undefined) onReady.reject(new Error(m.message));
      else if (m.id !== undefined && this.pending.has(m.id)) {
        const p = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.type === "result") p?.resolve({ pdf: m.pdf, log: m.log, ms: m.ms, memory: m.memory });
        else p?.reject(new Error(m.message));
      }
    };
    worker.onerror = (ev: ErrorEvent) => {
      const err = new Error("PDF worker failed: " + (ev.message || "unknown error"));
      ev.preventDefault();
      onReady.reject(err);
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
      if (client === this) client = null;
      this.terminate();
    };
    const init: InitRequest = { type: "init", wasm, lib };
    worker.postMessage(init, [wasm, lib]);
    this.meta = await onReady.promise;
    this.touch();
    return this.meta;
  }

  render(songs: SongSource[], config: string | null): Promise<WorkerRenderResult> {
    const id = this.nextId++;
    this.touch();
    return new Promise<WorkerRenderResult>((resolve, reject) => {
      if (!this.worker) { reject(new Error("PDF worker is not running")); return; }
      this.pending.set(id, { resolve, reject });
      const req: RenderRequest = { type: "render", id, songs, config };
      this.worker.postMessage(req);
    }).finally(() => this.touch());
  }

  touch(): void {
    window.clearTimeout(this.idle);
    this.idle = window.setTimeout(() => { if (!this.pending.size && client === this) disposeWasmEngine(); }, IDLE_MS);
  }

  terminate(): void {
    window.clearTimeout(this.idle);
    try { this.worker?.terminate(); } catch { /* already terminated */ }
    this.worker = null;
  }
}

// The worker runs from a Blob URL (no extra file in the plugin folder).
function spawnWorker(): Worker {
  const url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: "text/javascript" }));
  try {
    return new Worker(url, { name: "chordpro-pdf" });
  } catch (e) {
    throw new Error(`This device can't start the PDF worker: ${errorMessage(e)}`);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
}
