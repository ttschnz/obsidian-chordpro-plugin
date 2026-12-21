// Messages between the plugin (src/pdf-wasm.ts) and the PDF worker (src/pdf-worker.ts).
//   -> { type: "init", wasm: ArrayBuffer, lib: ArrayBuffer }
//   <- { type: "ready", meta, bootMs, memory } | { type: "error", message }
//   -> { type: "render", id, songs: [{ name, text }], config: string|null }
//   <- { type: "result", id, pdf: ArrayBuffer, log, ms, memory } | { type: "error", id, message }
// Both sides check what they receive (it crosses a thread boundary): parse*() return null for
// anything that isn't a message of the protocol.
import { isRecord } from "./util.ts";

/** A song file to render: its file name (shown in ChordPro's messages) and its text. */
export interface SongSource {
  name?: string;
  text: string | Uint8Array;
}

/** Versions in the engine's meta.json. */
export interface EngineMeta {
  chordpro?: string;
  zeroperl?: string;
}

export interface InitRequest {
  type: "init";
  wasm: ArrayBuffer | Uint8Array;
  lib: ArrayBuffer | Uint8Array;
}

export interface RenderRequest {
  type: "render";
  id: number;
  songs: SongSource[];
  config: string | null;
}

export type WorkerRequest = InitRequest | RenderRequest;

export interface ReadyResponse {
  type: "ready";
  meta: EngineMeta;
  bootMs: number;
  memory: number;
}

export interface ResultResponse {
  type: "result";
  id: number;
  pdf: ArrayBuffer;
  log: string;
  ms: number;
  memory: number;
}

/** Without `id`: the engine failed to start. */
export interface ErrorResponse {
  type: "error";
  id?: number;
  message: string;
}

export type WorkerResponse = ReadyResponse | ResultResponse | ErrorResponse;

const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" ? v : undefined);
const bytes = (v: unknown): ArrayBuffer | Uint8Array | undefined => (v instanceof ArrayBuffer || v instanceof Uint8Array ? v : undefined);

function parseSong(v: unknown): SongSource | undefined {
  if (!isRecord(v)) return undefined;
  const text = typeof v.text === "string" || v.text instanceof Uint8Array ? v.text : undefined;
  return text === undefined ? undefined : { name: str(v.name), text };
}

/** A request as received by the worker. `id` of a render request is kept even if the rest is broken. */
export function parseRequest(data: unknown): WorkerRequest | { type: "invalid"; id?: number } | null {
  if (!isRecord(data)) return null;
  if (data.type === "init") {
    const wasm = bytes(data.wasm), lib = bytes(data.lib);
    return wasm && lib ? { type: "init", wasm, lib } : { type: "invalid" };
  }
  if (data.type === "render") {
    const id = num(data.id);
    const songs = Array.isArray(data.songs) ? data.songs.map(parseSong) : [];
    const config = data.config == null ? null : str(data.config);
    if (id === undefined || config === undefined || !songs.every((s) => s !== undefined)) return { type: "invalid", id };
    return { type: "render", id, songs: songs.filter((s) => s !== undefined), config };
  }
  return null;
}

/** A message as received from the worker. */
export function parseResponse(data: unknown): WorkerResponse | null {
  if (!isRecord(data)) return null;
  if (data.type === "ready") {
    const meta = isRecord(data.meta) ? { chordpro: str(data.meta.chordpro), zeroperl: str(data.meta.zeroperl) } : {};
    return { type: "ready", meta, bootMs: num(data.bootMs) ?? 0, memory: num(data.memory) ?? 0 };
  }
  const id = num(data.id);
  if (data.type === "result" && id !== undefined && data.pdf instanceof ArrayBuffer) {
    return { type: "result", id, pdf: data.pdf, log: str(data.log) ?? "", ms: num(data.ms) ?? 0, memory: num(data.memory) ?? 0 };
  }
  if (data.type === "result") return { type: "error", id, message: "PDF worker sent no PDF" };
  if (data.type === "error") return { type: "error", id, message: str(data.message) ?? "" };
  return null;
}
