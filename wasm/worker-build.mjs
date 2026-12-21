// Bundles src/pdf-worker.ts (+ engine + zeroperl-ts) into one self-contained classic-worker
// script, returned as a string. Used by esbuild.config.mjs (embedded into main.js through the
// virtual module "virtual:chordpro-pdf-worker") and by test/pdf-wasm.mjs.
import esbuild from "esbuild";
import { readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const workerEntry = join(here, "..", "src", "pdf-worker.ts");

// zeroperl-ts 1.0.10 decides "browser or not" with `typeof window && typeof document`. Inside a
// Web Worker (and under Node) that is false, so it would try node:fs + import.meta.url to read
// zeroperl.wasm and ignore our `fetch` hook. Force the fetch path and drop the Node branch.
const PATCHES = [
  [`function Ee(){return typeof window<"u"&&typeof document<"u"}`, `function Ee(){return!0}`],
  [`new URL(q,import.meta.url).pathname`, `""`],
  [`await import("node:fs/promises")`, `(()=>{throw Error("zeroperl: no fs")})()`],
];
export const zeroperlPatch = {
  name: "zeroperl-patch",
  setup(b) {
    b.onLoad({ filter: /zeroperl-ts[\\/]dist[\\/]esm[\\/]index\.js$/ }, async (args) => {
      let src = await readFile(args.path, "utf8");
      for (const [from, to] of PATCHES) {
        const n = src.split(from).length - 1;
        if (n !== 1) throw new Error(`zeroperl-patch: expected 1 match of ${JSON.stringify(from)}, found ${n} — zeroperl-ts changed, update wasm/worker-build.mjs`);
        src = src.replace(from, to);
      }
      return { contents: src, loader: "js" };
    });
  },
};

/** @returns {Promise<{ code: string, inputs: string[] }>} */
export async function buildWorkerSource({ minify = true } = {}) {
  const r = await esbuild.build({
    entryPoints: [workerEntry],
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2020",
    write: false,
    minify,
    metafile: true,
    logLevel: "silent",
    mainFields: ["module", "main"],
    conditions: ["import"],
    plugins: [zeroperlPatch],
  });
  const code = r.outputFiles[0].text;
  const bad = code.match(/\bimport\.meta\b|["'`]node:|\brequire\(["'`]/);
  if (bad) throw new Error(`worker bundle unexpectedly contains ${bad[0]}`);
  return { code, inputs: Object.keys(r.metafile.inputs).map((p) => join(process.cwd(), p)) };
}

/** esbuild plugin: `import WORKER from "virtual:chordpro-pdf-worker"` -> worker source string. */
export const workerVirtualModule = {
  name: "chordpro-pdf-worker",
  setup(b) {
    b.onResolve({ filter: /^virtual:chordpro-pdf-worker$/ }, (a) => ({ path: a.path, namespace: "chordpro-pdf-worker" }));
    b.onLoad({ filter: /.*/, namespace: "chordpro-pdf-worker" }, async () => {
      const { code, inputs } = await buildWorkerSource();
      return { contents: `export default ${JSON.stringify(code)};`, loader: "js", watchFiles: inputs };
    });
  },
};
