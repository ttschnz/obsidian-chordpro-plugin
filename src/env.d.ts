// Ambient declarations for things the build provides.

/** The PDF worker bundle as a string (esbuild plugin in wasm/worker-build.mjs). */
declare module "virtual:chordpro-pdf-worker" {
  const source: string;
  export default source;
}

interface Window {
  /** Tests point the engine download at a local server (see src/pdf-wasm.ts). */
  chordproEngineBaseUrl?: string;
}
