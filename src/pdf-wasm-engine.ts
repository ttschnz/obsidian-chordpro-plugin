// ChordPro (Perl) running inside zeroperl (Perl 5.42 compiled to WASI). Runs in the PDF
// web worker (src/pdf-worker.ts), and under Node in test/pdf-wasm.mjs. No DOM, no Node APIs.
//
// Assets (built by wasm/build-assets.mjs):
//   wasm  zeroperl.wasm bytes
//   lib   chordpro-lib.tar: shim/ (pure-Perl stand-ins for XS modules), lib/ (ChordPro + CPAN), meta.json
//
// `@6over3/zeroperl-ts` is bundled with a small patch (wasm/worker-build.mjs) so it always loads
// the wasm through the `fetch` hook instead of node:fs / import.meta.url.
import { ZeroPerl, MemoryFileSystem } from "@6over3/zeroperl-ts";
import type { ZeroPerlResult } from "@6over3/zeroperl-ts";
import type { EngineMeta, SongSource } from "./pdf-protocol.ts";
import { errorMessage, isRecord } from "./util.ts";

const enc = new TextEncoder();
const dec = new TextDecoder();

/** A file in a tar archive; `data` is a view into the archive. */
export interface TarEntry {
  path: string;
  data: Uint8Array;
}

/** A rendered PDF with ChordPro's messages. */
export interface RenderResult {
  pdf: Uint8Array<ArrayBuffer>;
  log: string;
  ms: number;
}

/** Minimal ustar reader. */
export function untar(buf: ArrayBuffer | Uint8Array): TarEntry[] {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const out: TarEntry[] = [];
  const str = (off: number, len: number) => { let e = off; while (e < off + len && u8[e]) e++; return dec.decode(u8.subarray(off, e)); };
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

const q = (s: string) => "'" + String(s).replace(/\\/g, "\\\\").replace(/'/g, "\\'") + "'";
// file names inside the VFS: keep the song's base name (it appears in ChordPro's warnings),
// but restrict it to something harmless
const safeName = (n: string | undefined, i: number) => (String(n || `song${i}`).replace(/^.*[\\/]/, "").replace(/[\x00-\x1f'"\\]/g, "_") /* eslint-disable-line no-control-regex -- file names reach Perl source */ || `song${i}`).replace(/(\.cho(pro)?)?$/i, ".cho");

/** What zeroperl-ts gets from its `fetch` hook: the wasm bytes we already have (it only calls arrayBuffer()). */
class WasmResponse extends Response {
  readonly wasm: ArrayBuffer;
  constructor(wasm: ArrayBuffer) {
    super(null);
    this.wasm = wasm;
  }
  override arrayBuffer(): Promise<ArrayBuffer> {
    return Promise.resolve(this.wasm);
  }
}

export class ChordProEngine {
  readonly wasm: ArrayBuffer;
  readonly files: TarEntry[];
  readonly meta: EngineMeta;
  mfs = new MemoryFileSystem({ "/": "" });
  perl: ZeroPerl | null = null;
  log = "";
  runs = 0;
  bootMs = 0;
  /** the interpreter is unusable (trap or exit()): boot again before the next render */
  dead = false;

  private constructor(wasm: ArrayBuffer, files: TarEntry[], meta: EngineMeta) {
    this.wasm = wasm;
    this.files = files;
    this.meta = meta;
  }

  static async create({ wasm, lib }: { wasm: ArrayBuffer | Uint8Array; lib: ArrayBuffer | Uint8Array }): Promise<ChordProEngine> {
    const files = untar(lib);
    const meta = files.find((f) => f.path === "meta.json");
    const e = new ChordProEngine(wasm instanceof ArrayBuffer ? wasm : wasm.slice().buffer, files, meta ? parseMeta(dec.decode(meta.data)) : {});
    await e._boot();
    return e;
  }

  async _boot(): Promise<void> {
    const t0 = now();
    const mfs = new MemoryFileSystem({ "/": "" });
    for (const f of this.files) if (f.path !== "meta.json") mfs.addFile("/" + f.path, f.data);
    mfs.addFile("/work/.keep", new Uint8Array(0));
    this.mfs = mfs;
    this.log = "";
    const sink = (d: string | Uint8Array) => { this.log += typeof d === "string" ? d : dec.decode(d); };
    const bytes = this.wasm;
    const perl = await ZeroPerl.create({
      fileSystem: mfs,
      env: { HOME: "/work", USER: "obsidian", LANG: "C.UTF-8" },
      stdout: sink, stderr: sink,
      fetch: () => Promise.resolve(new WasmResponse(bytes)),
    });
    this.perl = perl;
    const r = await perl.eval(`$| = 1; use lib '/shim', '/lib'; chdir '/work' or die "chdir: $!";
      require ChordPro; ChordPro->import; require ChordPro::Paths; 1;`);
    perl.flush();
    if (!r.success) throw new Error("ChordPro failed to load: " + (r.error || "") + "\n" + this.log.slice(-2000));
    this.runs = 0;
    this.bootMs = now() - t0;
  }

  /** Memory of the wasm instance in bytes (linear memory). */
  get memoryBytes(): number {
    try {
      // zeroperl-ts has no public API for this; its (private) `exports` are the wasm instance's
      const ex: unknown = this.perl && Reflect.get(this.perl, "exports");
      return isRecord(ex) && ex.memory instanceof WebAssembly.Memory ? ex.memory.buffer.byteLength : 0;
    } catch { return 0; }
  }

  /** Render songs into one PDF (several songs = songbook, in the given order). */
  async render({ songs, config }: { songs: SongSource[]; config?: string | null }): Promise<RenderResult> {
    if (!this.perl || this.dead) await this._boot();
    const perl = this.perl;
    if (!perl) throw new Error("ChordPro engine failed to start");
    const t0 = now();
    const n = ++this.runs;
    const dir = `/work/job${n}`;
    const paths: string[] = [];
    const argv: string[] = [];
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
    let r: ZeroPerlResult;
    try {
      r = await perl.eval(`@ARGV = (${argv.map(q).join(", ")}); main::run(); 1;`);
      perl.flush();
    } catch (e) {
      this.dead = true; // trap inside wasm: start over next time
      throw new Error("ChordPro crashed: " + errorMessage(e) + tail(this.log));
    }
    const log = this.log.split(dir + "/").join("").replace(/(^|")\d{3}\//gm, "$1"); // show plain song file names
    const node = this.mfs.lookup(out);
    let pdf: Uint8Array<ArrayBuffer> | null = null;
    if (node && node.type === "file") {
      const c = node.content;
      pdf = c instanceof Uint8Array ? c.slice() : new Uint8Array(await c.arrayBuffer());
    }
    // free the job's files
    try { const parent = this.mfs.lookup("/work"); if (parent?.type === "dir") delete parent.entries[`job${n}`]; } catch { /* already gone */ }
    if (!r.success || r.exitCode) {
      if (r.exitCode) this.dead = true; // perl called exit(): interpreter is gone
      throw new Error((r.error || `ChordPro exited with ${r.exitCode}`).trim() + tail(log));
    }
    if (!pdf || pdf.length < 100) throw new Error("ChordPro produced no PDF" + tail(log));
    return { pdf, log, ms: now() - t0 };
  }

  dispose(): void {
    try { this.perl?.dispose(); } catch { /* interpreter already torn down */ }
    this.perl = null;
  }
}

/** The versions in the engine's meta.json. */
function parseMeta(json: string): EngineMeta {
  const m: unknown = JSON.parse(json);
  if (!isRecord(m)) return {};
  return {
    chordpro: typeof m.chordpro === "string" ? m.chordpro : undefined,
    zeroperl: typeof m.zeroperl === "string" ? m.zeroperl : undefined,
  };
}

const tail = (log: string) => (log.trim() ? "\n" + log.trim().split("\n").slice(-8).join("\n") : "");
const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
