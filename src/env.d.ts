// Ambient declarations for things the build provides.

/** The PDF worker bundle as a string (esbuild plugin in wasm/worker-build.mjs). */
declare module "virtual:chordpro-pdf-worker" {
  const source: string;
  export default source;
}

interface Window {
  /** Tests point the engine download at a local server (see src/pdf-wasm.ts). */
  chordproEngineBaseUrl?: string;
  /** Electron's Node require(), in the desktop app only (see src/pdf.ts). */
  require?: (id: "child_process") => typeof import("child_process");
}
