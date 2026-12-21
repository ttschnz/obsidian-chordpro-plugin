// Build the plugin into dist/ (main.js, manifest.json, styles.css).
//   npm run build                          production build (what the release workflow runs)
//   npm run dev                            rebuild on change
//   npm run dev -- --vault <vault folder>  ... and install into <vault>/.obsidian/plugins/chordpro-songs/
//   npm run build -- --vault <vault>       one-off build + install
// When installing, the PDF engine files (dist/zeroperl.wasm, dist/chordpro-lib.tar, built by
// `npm run build:wasm`) are copied along if present, and only if they changed (they are large and
// vaults are often synced). Without them the plugin downloads the engine on first use.
import esbuild from "esbuild";
import process from "node:process";
import { builtinModules } from "node:module";
import { cpSync, mkdirSync, existsSync, statSync, readFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { workerVirtualModule } from "./wasm/worker-build.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const prod = args.includes("production");
const vi = args.indexOf("--vault");
const vault = vi >= 0 ? resolve(args[vi + 1]) : null;
const manifest = JSON.parse(readFileSync(join(here, "manifest.json"), "utf8"));
const dist = join(here, "dist");
const ENGINE_FILES = ["zeroperl.wasm", "chordpro-lib.tar"];

const banner = `/*
ChordPro Songs for Obsidian - bundled file, see https://github.com/ttschnz/obsidian-chordpro-plugin for the source.
Contains @6over3/zeroperl-ts (Apache-2.0). Third-party licenses: THIRD_PARTY_NOTICES.md in the repository.
*/`;

function copyStatic() {
	mkdirSync(dist, { recursive: true });
	for (const f of ["manifest.json", "styles.css"]) cpSync(join(here, f), join(dist, f));
}

function install() {
	if (!vault) return;
	if (!existsSync(join(vault, ".obsidian"))) {
		console.log(`no .obsidian folder in ${vault}, not installing`);
		return;
	}
	const target = join(vault, ".obsidian", "plugins", manifest.id);
	mkdirSync(target, { recursive: true });
	for (const f of ["main.js", "manifest.json", "styles.css"]) cpSync(join(dist, f), join(target, f));
	for (const f of ENGINE_FILES) {
		const src = join(dist, f), dst = join(target, f);
		if (!existsSync(src)) continue;
		const a = statSync(src), b = existsSync(dst) && statSync(dst);
		if (b && b.size === a.size && Math.abs(b.mtimeMs - a.mtimeMs) < 2000) continue; // some file systems round mtimes
		cpSync(src, dst, { preserveTimestamps: true });
		console.log(`copied ${f} (${(a.size / 1048576).toFixed(1)} MiB)`);
	}
	console.log(`installed into ${target}`);
}

const context = await esbuild.context({
	banner: { js: banner },
	entryPoints: [join(here, "src", "main.ts")],
	bundle: true,
	external: [
		"obsidian",
		"electron",
		"@codemirror/autocomplete",
		"@codemirror/collab",
		"@codemirror/commands",
		"@codemirror/language",
		"@codemirror/lint",
		"@codemirror/search",
		"@codemirror/state",
		"@codemirror/view",
		"@lezer/common",
		"@lezer/highlight",
		"@lezer/lr",
		...builtinModules,
	],
	format: "cjs",
	platform: "browser",
	target: "es2021",
	logLevel: "info",
	sourcemap: prod ? false : "inline",
	treeShaking: true,
	outfile: join(dist, "main.js"),
	minify: prod,
	plugins: [
		workerVirtualModule,
		{
			name: "copy-and-install",
			setup(build) {
				build.onEnd((result) => {
					if (result.errors.length) return;
					copyStatic();
					install();
				});
			},
		},
	],
});

if (prod || !args.includes("--watch")) {
	await context.rebuild();
	await context.dispose();
} else {
	await context.watch();
}
