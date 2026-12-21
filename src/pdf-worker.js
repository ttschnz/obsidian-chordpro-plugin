// Web Worker entry for the WebAssembly PDF engine. Bundled separately (iife, see
// wasm/worker-build.mjs) and embedded into main.js as a string; started from a Blob URL.
// Only uses `self.onmessage` / `self.postMessage`, so the same code also runs with a stand-in
// `self` (main-thread fallback in src/pdf-wasm.js, Node worker_threads in the tests).
//
// Protocol:
//   -> { type: "init", wasm: ArrayBuffer, lib: ArrayBuffer }
//   <- { type: "ready", meta, bootMs, memory } | { type: "error", message }
//   -> { type: "render", id, songs: [{ name, text }], config: string|null }
//   <- { type: "result", id, pdf: ArrayBuffer, log, ms, memory } | { type: "error", id, message }
import { ChordProEngine } from "./pdf-wasm-engine.js";

let engine = null;
let booting = null;
let queue = Promise.resolve();

self.onmessage = (ev) => {
  const msg = ev.data || {};
  if (msg.type === "init") {
    booting = ChordProEngine.create({ wasm: msg.wasm, lib: msg.lib }).then(
      (e) => { engine = e; self.postMessage({ type: "ready", meta: { chordpro: e.meta.chordpro, zeroperl: e.meta.zeroperl }, bootMs: e.bootMs, memory: e.memoryBytes }); },
      (err) => { self.postMessage({ type: "error", message: "init: " + (err?.message || String(err)) }); },
    );
  } else if (msg.type === "render") {
    // one render at a time: the interpreter is single-threaded and not reentrant
    queue = queue.then(async () => {
      try {
        await booting;
        if (!engine) throw new Error("ChordPro engine failed to start");
        const r = await engine.render({ songs: msg.songs, config: msg.config });
        const buf = r.pdf.buffer.byteLength === r.pdf.length ? r.pdf.buffer : r.pdf.slice().buffer;
        self.postMessage({ type: "result", id: msg.id, pdf: buf, log: r.log, ms: r.ms, memory: engine.memoryBytes }, [buf]);
      } catch (err) {
        self.postMessage({ type: "error", id: msg.id, message: err?.message || String(err) });
      }
    });
  }
};
