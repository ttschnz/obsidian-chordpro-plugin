// Web Worker entry for the WebAssembly PDF engine. Bundled separately (iife, see
// wasm/worker-build.mjs) and embedded into main.js as a string; started from a Blob URL.
// Only uses `self.onmessage` / `self.postMessage`, so the same code also runs with a stand-in
// `self` (Node worker_threads in test/pdf-wasm.mjs).
// The messages are described in src/pdf-protocol.ts.
import { ChordProEngine } from "./pdf-wasm-engine.ts";
import { parseRequest } from "./pdf-protocol.ts";
import type { WorkerResponse } from "./pdf-protocol.ts";
import { errorMessage } from "./util.ts";

/** The worker's global scope, as far as it is used here (the DOM typings describe a window). */
interface WorkerScope {
  onmessage: ((ev: MessageEvent) => void) | null;
  postMessage(message: WorkerResponse, transfer?: Transferable[]): void;
}
declare const self: WorkerScope;

let engine: ChordProEngine | null = null;
let booting: Promise<void> | null = null;
let queue = Promise.resolve();

self.onmessage = (ev) => {
  const msg = parseRequest(ev.data);
  if (msg?.type === "init") {
    booting = ChordProEngine.create({ wasm: msg.wasm, lib: msg.lib }).then(
      (e) => { engine = e; self.postMessage({ type: "ready", meta: { chordpro: e.meta.chordpro, zeroperl: e.meta.zeroperl }, bootMs: e.bootMs, memory: e.memoryBytes }); },
      (err) => { self.postMessage({ type: "error", message: "init: " + errorMessage(err) }); },
    );
  } else if (msg?.type === "render") {
    // one render at a time: the interpreter is single-threaded and not reentrant
    queue = queue.then(async () => {
      try {
        await booting;
        if (!engine) throw new Error("ChordPro engine failed to start");
        const r = await engine.render({ songs: msg.songs, config: msg.config });
        const buf = r.pdf.buffer.byteLength === r.pdf.length ? r.pdf.buffer : r.pdf.slice().buffer;
        self.postMessage({ type: "result", id: msg.id, pdf: buf, log: r.log, ms: r.ms, memory: engine.memoryBytes }, [buf]);
      } catch (err) {
        self.postMessage({ type: "error", id: msg.id, message: errorMessage(err) });
      }
    });
  } else if (msg?.type === "invalid") {
    self.postMessage({ type: "error", id: msg.id, message: "invalid request" });
  }
};
