// ChordPro (Perl) running inside zeroperl (Perl 5.42 compiled to WASI). Runs in the PDF
// web worker (src/pdf-worker.js), and under Node in test/pdf-wasm.mjs. No DOM, no Node APIs.
//
// Assets (built by wasm/build-assets.mjs):
//   wasm  zeroperl.wasm bytes
//   lib   chordpro-lib.tar: shim/ (pure-Perl stand-ins for XS modules), lib/ (ChordPro + CPAN), meta.json
//
// `@6over3/zeroperl-ts` is bundled with a small patch (wasm/worker-build.mjs) so it always loads
// the wasm through the `fetch` hook instead of node:fs / import.meta.url.
import { ZeroPerl, MemoryFileSystem } from "@6over3/zeroperl-ts";

const enc = new TextEncoder();
const dec = new TextDecoder();

/** Minimal ustar reader: returns [{ path, data }] (data are views into `buf`). */
export function untar(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const out = [];
  const str = (off, len) => { let e = off; while (e < off + len && u8[e]) e++; return dec.decode(u8.subarray(off, e)); };
  for (let off = 0; off + 512 <= u8.length; ) {
    const name = str(off, 100);
    if (!name) break;
    const size = parseInt(str(off + 124, 12).trim() || "0", 8);
    const type = String.fromCharCode(u8[off + 156] || 48);
    const prefix = str(off + 345, 155);
    const data = u8.subarray(off + 512, off + 512 + size);
    if (type === "0" || type === "\0") out.push({ path: prefix ? prefix + "/" + name : name, data });
    off += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

const q = (s) => "'" + String(s).replace(/\\/g, "\\\\").replace(/'/g, "\\'") + "'";
// file names inside the VFS: keep the song's base name (it appears in ChordPro's warnings),
// but restrict it to something harmless
const safeName = (n, i) => (String(n || `song${i}`).replace(/^.*[\\/]/, "").replace(/[\x00-\x1f'"\\]/g, "_") /* eslint-disable-line no-control-regex -- file names reach Perl source */ || `song${i}`).replace(/(\.cho(pro)?)?$/i, ".cho");

export class ChordProEngine {
  /**
   * @param {{ wasm: ArrayBuffer|Uint8Array, lib: ArrayBuffer|Uint8Array }} assets
   */
  static async create({ wasm, lib }) {
    const e = new ChordProEngine();
    e.wasm = wasm instanceof ArrayBuffer ? wasm : wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength);
    e.files = untar(lib);
    const meta = e.files.find((f) => f.path === "meta.json");
    e.meta = meta ? JSON.parse(dec.decode(meta.data)) : {};
    await e._boot();
    return e;
  }

  async _boot() {
    const t0 = now();
    const mfs = new MemoryFileSystem({ "/": "" });
    for (const f of this.files) if (f.path !== "meta.json") mfs.addFile("/" + f.path, f.data);
    mfs.addFile("/work/.keep", new Uint8Array(0));
    this.mfs = mfs;
    this.log = "";
    const sink = (d) => { this.log += typeof d === "string" ? d : dec.decode(d); };
    const bytes = this.wasm;
    this.perl = await ZeroPerl.create({
      fileSystem: mfs,
      env: { HOME: "/work", USER: "obsidian", LANG: "C.UTF-8" },
      stdout: sink, stderr: sink,
      fetch: async () => ({ arrayBuffer: async () => bytes }),
    });
    const r = await this.perl.eval(`$| = 1; use lib '/shim', '/lib'; chdir '/work' or die "chdir: $!";
      require ChordPro; ChordPro->import; require ChordPro::Paths; 1;`);
    this.perl.flush();
    if (!r.success) throw new Error("ChordPro failed to load: " + (r.error || "") + "\n" + this.log.slice(-2000));
    this.runs = 0;
    this.bootMs = now() - t0;
  }

  /** Memory of the wasm instance in bytes (linear memory). */
  get memoryBytes() {
    try { return this.perl.exports.memory.buffer.byteLength; } catch { return 0; }
  }

  /**
   * Render songs into one PDF (several songs = songbook, in the given order).
   * @param {{ songs: {name?: string, text: string}[], config?: string|null }} job
   * @returns {Promise<{ pdf: Uint8Array, log: string, ms: number }>}
   */
  async render({ songs, config }) {
    if (!this.perl || this.dead) await this._boot();
    const t0 = now();
    const n = ++this.runs;
    const dir = `/work/job${n}`;
    const paths = [];
    const argv = [];
    if (config != null && config !== "") {
      this.mfs.addFile(`${dir}/config.json`, enc.encode(config));
      argv.push("--config", `${dir}/config.json`);
    }
    songs.forEach((s, i) => {
      const p = `${dir}/${String(i + 1).padStart(3, "0")}/${safeName(s.name, i + 1)}`;
      this.mfs.addFile(p, typeof s.text === "string" ? enc.encode(s.text) : s.text);
      paths.push(p);
    });
    const out = `${dir}/out.pdf`;
    argv.push("-o", out, ...paths);
    this.log = "";
    let r;
    try {
      r = await this.perl.eval(`@ARGV = (${argv.map(q).join(", ")}); main::run(); 1;`);
      this.perl.flush();
    } catch (e) {
      this.dead = true; // trap inside wasm: start over next time
      throw new Error("ChordPro crashed: " + (e?.message || e) + tail(this.log));
    }
    const log = this.log.split(dir + "/").join("").replace(/(^|")\d{3}\//gm, "$1"); // show plain song file names
    const node = this.mfs.lookup(out);
    let pdf = null;
    if (node && node.type === "file") {
      const c = node.content;
      pdf = c instanceof Uint8Array ? c.slice() : new Uint8Array(await c.arrayBuffer());
    }
    // free the job's files
    try { const parent = this.mfs.lookup("/work"); if (parent?.entries) delete parent.entries[`job${n}`]; } catch { /* already gone */ }
    if (!r.success || r.exitCode) {
      if (r.exitCode) this.dead = true; // perl called exit(): interpreter is gone
      throw new Error((r.error || `ChordPro exited with ${r.exitCode}`).trim() + tail(log));
    }
    if (!pdf || pdf.length < 100) throw new Error("ChordPro produced no PDF" + tail(log));
    return { pdf, log, ms: now() - t0 };
  }

  dispose() {
    try { this.perl?.dispose(); } catch { /* interpreter already torn down */ }
    this.perl = null;
  }
}

const tail = (log) => (log.trim() ? "\n" + log.trim().split("\n").slice(-8).join("\n") : "");
const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
