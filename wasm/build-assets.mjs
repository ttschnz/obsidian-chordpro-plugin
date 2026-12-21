#!/usr/bin/env node
// Assemble the WebAssembly PDF engine assets for the plugin (see README.md in this folder).
//
//   node wasm/build-assets.mjs [--songs <dir>] [--config <json>] [--chordpro <path>] [--out <dir>]
//
// Output (into dist/, gitignored; `npm run dev -- --vault <dir>` copies them into a vault's plugin folder,
// the release workflow attaches them to the plugin's GitHub release, where the plugin downloads them):
//   dist/zeroperl.wasm      Perl 5.42 for WASI, copied unchanged from @6over3/zeroperl-ts
//   dist/chordpro-lib.tar   shim/  pure-Perl stand-ins for XS modules zeroperl lacks
//                           lib/   ChordPro + CPAN modules (only the files actually used) + ChordPro/res
//                           licenses/  license texts of everything in the two files
//                           meta.json
//   wasm/engine.json        versions, sizes and SHA-256 of the two files (committed; the plugin
//                           embeds it to verify the engine, and the release workflow checks that
//                           its own build matches it)
//
// How "only the files actually used" is determined: the complete pure-Perl module trees of the
// installed (nix) chordpro are mounted into an in-memory file system, ChordPro is run *inside
// zeroperl* on songs (test/fixtures/songs as one songbook, plus wasm/trace/*.cho, with a typical
// user config and with ChordPro's default config, which turns on chord diagrams), and every file
// whose contents the interpreter touched is recorded. Those files (plus ChordPro's
// res/config and res/fonts, so built-in presets referenced from a user config keep working)
// go into the bundle. The run happens with the shims first in @INC, exactly like at runtime.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const here = path.dirname(fileURLToPath(import.meta.url));
const pluginDir = path.join(here, "..");
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const songsDir = path.resolve(opt("--songs", path.join(pluginDir, "test", "fixtures", "songs")));
const configFile = path.resolve(opt("--config", path.join(pluginDir, "test", "fixtures", "a5-german.json")));
const outDir = path.resolve(opt("--out", path.join(pluginDir, "dist")));
const verbose = args.includes("--verbose");

// Module trees we never want: GUI, and the XS modules replaced by shims.
const SKIP_DIST = /-(Wx|Alien-wxWidgets|Object-Pad|XS-Parse-Keyword|XS-Parse-Sublike)-[\d.]+$/;
// Always shipped (resources looked up by ChordPro at runtime, small).
const ALWAYS = [/^ChordPro\/res\/config\//, /^ChordPro\/res\/fonts\//];

// ---------------------------------------------------------------- locate chordpro + perl trees
function locateChordPro() {
  let bin = opt("--chordpro");
  if (!bin) bin = execFileSync("sh", ["-c", "command -v chordpro"], { encoding: "utf8" }).trim();
  bin = fs.realpathSync(bin);
  const head = fs.readFileSync(bin, "utf8").split("\n").slice(0, 5).join("\n");
  const perl = head.match(/^#!\s*(\S+)/)?.[1];
  const useLib = head.match(/^use lib (.*);$/m)?.[1];
  if (!perl || !useLib) throw new Error(`${bin}: expected a nix-style wrapper (#!perl + use lib "..."). Pass --chordpro <script>.`);
  const libs = [...useLib.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  const perlCore = execFileSync(perl, ["-MConfig", "-e", "print $Config{privlibexp}"], { encoding: "utf8" }).trim();
  const version = execFileSync(bin, ["--version"], { encoding: "utf8" }).trim();
  return { bin, perl, libs, perlCore, version };
}

// Pure-Perl roots of a `use lib` dir: <dir>/<perlver> and <dir> itself, never the arch dirs.
function pureRoots(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory() && /^5\.\d+\.\d+$/.test(e.name)) out.push(path.join(dir, e.name));
  }
  out.push(dir);
  return out;
}

function walk(root, cb, rel = "") {
  for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
    const r = rel ? rel + "/" + e.name : e.name;
    if (e.isDirectory()) {
      if (/-thread-multi$|^auto$|^x86_64|^aarch64|^5\.\d+\.\d+$/.test(e.name) && rel === "") continue;
      walk(root, cb, r);
    } else if (e.isFile()) cb(r, path.join(root, r));
  }
}

// ---------------------------------------------------------------- tar (ustar) writer
function tarHeader(name, size) {
  const h = Buffer.alloc(512);
  if (/[^\x20-\x7e]/.test(name)) throw new Error("non-ASCII path in bundle: " + name);
  let prefix = "";
  if (name.length > 100) {
    let cut = -1;
    for (let j = name.indexOf("/"); j >= 0; j = name.indexOf("/", j + 1)) if (j <= 155 && name.length - j - 1 <= 100) { cut = j; break; }
    if (cut < 0) throw new Error("path too long for ustar: " + name);
    prefix = name.slice(0, cut); name = name.slice(cut + 1);
  }
  const put = (s, off, len) => h.write(s, off, len, "ascii");
  const oct = (n, len) => n.toString(8).padStart(len - 1, "0") + "\0";
  put(name, 0, 100);
  put(oct(0o644, 8), 100, 8); put(oct(0, 8), 108, 8); put(oct(0, 8), 116, 8);
  put(oct(size, 12), 124, 12); put(oct(0, 12), 136, 12);
  h.fill(" ", 148, 156); put("0", 156, 1);
  put("ustar\0", 257, 6); put("00", 263, 2); put(prefix, 345, 155);
  let sum = 0; for (const b of h) sum += b;
  put(sum.toString(8).padStart(6, "0") + "\0 ", 148, 8);
  return h;
}
function writeTar(entries) {
  const parts = [];
  for (const [name, data] of entries) {
    parts.push(tarHeader(name, data.length), data);
    const pad = (512 - (data.length % 512)) % 512;
    if (pad) parts.push(Buffer.alloc(pad));
  }
  parts.push(Buffer.alloc(1024));
  return Buffer.concat(parts);
}

// ---------------------------------------------------------------- trace inside zeroperl
async function trace(cp) {
  const require = createRequire(import.meta.url);
  const zpDir = path.resolve(path.dirname(require.resolve("@6over3/zeroperl-ts", { paths: [pluginDir] })), "..", "..");
  const { ZeroPerl, MemoryFileSystem } = await import(pathToFileURL(path.join(zpDir, "dist", "esm", "index.js")).href);

  // mounts: /full/NN = pure-Perl roots of every chordpro dependency, /core = perl's own pure-Perl lib
  const mounts = [];
  for (const lib of cp.libs) {
    const dist = lib.replace(/\/lib\/perl5\/site_perl$/, "");
    if (SKIP_DIST.test(dist)) continue;
    for (const r of pureRoots(lib)) mounts.push(r);
  }
  const files = []; // [vfsPath, hostPath, root, rel]
  mounts.forEach((root, i) => walk(root, (rel, abs) => files.push([`/full/${i}/${rel}`, abs, root, rel])));
  walk(cp.perlCore, (rel, abs) => { if (rel.endsWith(".pm") || rel.endsWith(".pl")) files.push([`/core/${rel}`, abs, cp.perlCore, rel]); });
  const shimFiles = [];
  walk(path.join(here, "shim"), (rel, abs) => shimFiles.push([`/shim/${rel}`, abs]));

  const songs = fs.readdirSync(songsDir, { recursive: true }).filter((f) => f.endsWith(".cho")).sort().map((f) => path.join(songsDir, f));
  const probes = fs.readdirSync(path.join(here, "trace")).filter((f) => f.endsWith(".cho")).map((f) => path.join(here, "trace", f));
  const runs = [
    { label: `songbook of ${songs.length} songs, user config`, files: songs, config: true },
    { label: "probes, user config", files: probes, config: true },
    { label: "probes, default config (diagrams on)", files: probes, config: false },
  ];

  const used = new Map(); // vfsPath -> entry
  const byVfs = new Map(files.map((f) => [f[0], f]));
  const incList = mounts.map((_, i) => `'/full/${i}'`).join(", ");
  for (const run of runs) {
    const mfs = new MemoryFileSystem({ "/": "" });
    const cache = new Map();
    const track = (vfs, abs) => {
      mfs.addFile(vfs, new Uint8Array(0));
      const node = mfs.lookup(vfs);
      Object.defineProperty(node, "content", {
        get() { used.set(vfs, byVfs.get(vfs)); let b = cache.get(abs); if (!b) cache.set(abs, (b = new Uint8Array(fs.readFileSync(abs)))); return b; },
        set() {}, configurable: true,
      });
    };
    for (const [vfs, abs] of files) track(vfs, abs);
    for (const [vfs, abs] of shimFiles) mfs.addFile(vfs, new Uint8Array(fs.readFileSync(abs)));
    const argv = [];
    if (run.config) { mfs.addFile("/work/config.json", new Uint8Array(fs.readFileSync(configFile))); argv.push("--config", "/work/config.json"); }
    run.files.forEach((f, i) => { const p = `/work/in/${i}.cho`; mfs.addFile(p, new Uint8Array(fs.readFileSync(f))); argv.push(p); });
    argv.push("-o", "/work/out.pdf");
    let err = "";
    const perl = await ZeroPerl.create({ fileSystem: mfs, env: { HOME: "/work", USER: "obsidian" }, stdout: () => {}, stderr: (d) => { err += typeof d === "string" ? d : new TextDecoder().decode(d); } });
    const t0 = performance.now();
    const r = await perl.eval(`use lib '/shim', ${incList}; push @INC, '/core'; chdir '/work';
      @ARGV = (${argv.map((a) => `'${a}'`).join(", ")});
      require ChordPro; ChordPro->import; main::run(); 1;`);
    perl.flush();
    const out = mfs.lookup("/work/out.pdf");
    const size = out?.content?.length ?? out?.content?.size ?? 0;
    perl.dispose();
    console.log(`  trace: ${run.label}: ${r.success ? "ok" : "FAILED"} ${(performance.now() - t0).toFixed(0)} ms, pdf ${size} bytes`);
    if (!r.success || !size) throw new Error(`trace run failed: ${r.error}\n${err.slice(-3000)}`);
    if (verbose) console.log(err);
  }
  return { used: [...used.values()], zpDir };
}

// ---------------------------------------------------------------- main
const t0 = performance.now();
const cp = locateChordPro();
console.log(`chordpro: ${cp.bin}\n  ${cp.version}\n  perl core lib: ${cp.perlCore}`);
const { used, zpDir } = await trace(cp);

const entries = new Map(); // tar path -> Buffer
const origin = {};
for (const [vfs, abs, root, rel] of used) {
  if (vfs.startsWith("/core/")) origin.core = (origin.core || 0) + 1;
  const name = "lib/" + rel;
  if (entries.has(name)) continue; // first root wins, like @INC
  entries.set(name, fs.readFileSync(abs));
}
// whole res/config + res/fonts from the ChordPro tree
const cpRoot = used.find(([, , , rel]) => rel === "ChordPro.pm")?.[2];
walk(cpRoot, (rel, abs) => { if (ALWAYS.some((re) => re.test(rel)) && !entries.has("lib/" + rel)) entries.set("lib/" + rel, fs.readFileSync(abs)); });
walk(path.join(here, "shim"), (rel, abs) => entries.set("shim/" + rel, fs.readFileSync(abs)));
walk(path.join(here, "licenses"), (rel, abs) => entries.set("licenses/" + rel, fs.readFileSync(abs)));

const zpPkg = JSON.parse(fs.readFileSync(path.join(zpDir, "package.json"), "utf8"));
const wasm = fs.readFileSync(path.join(zpDir, "dist", "esm", "zeroperl.wasm"));
const sorted = [...entries.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
const meta = {
  chordpro: cp.version.replace(/^This is ChordPro (core )?/i, ""),
  zeroperl: zpPkg.version,
  wasmSha256: crypto.createHash("sha256").update(wasm).digest("hex"),
  files: sorted.length,
  modules: sorted.filter(([n]) => n.endsWith(".pm")).map(([n]) => n),
};
sorted.unshift(["meta.json", Buffer.from(JSON.stringify(meta, null, 1))]);
const tar = writeTar(sorted);

fs.mkdirSync(outDir, { recursive: true });
// leave unchanged files alone (keeps mtimes, so the install step doesn't re-copy 25 MB into the synced vault)
const writeIfChanged = (f, data) => { if (!(fs.existsSync(f) && fs.readFileSync(f).equals(data))) fs.writeFileSync(f, data); };
writeIfChanged(path.join(outDir, "chordpro-lib.tar"), tar);
writeIfChanged(path.join(outDir, "zeroperl.wasm"), wasm);

// what the plugin checks the engine files against (they are attached to every plugin release)
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const files = { "zeroperl.wasm": { size: wasm.length, sha256: sha(wasm) }, "chordpro-lib.tar": { size: tar.length, sha256: sha(tar) } };
const engine = {
  chordpro: meta.chordpro,
  zeroperl: meta.zeroperl,
  files,
};
writeIfChanged(path.join(here, "engine.json"), Buffer.from(JSON.stringify(engine, null, "\t") + "\n"));

const mb = (n) => (n / 1048576).toFixed(2) + " MiB";
console.log(`modules: ${meta.modules.length} .pm (${origin.core || 0} from perl core not embedded in zeroperl), ${sorted.length} files total`);
console.log(`wrote ${path.join(outDir, "chordpro-lib.tar")} (${mb(tar.length)})`);
console.log(`wrote ${path.join(outDir, "zeroperl.wasm")} (${mb(wasm.length)}, zeroperl-ts ${zpPkg.version})`);
console.log(`engine.json: ChordPro ${engine.chordpro}, zeroperl ${engine.zeroperl}`);
console.log(`done in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
