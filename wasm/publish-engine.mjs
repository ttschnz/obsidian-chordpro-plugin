#!/usr/bin/env node
// Upload the PDF engine files as the GitHub release the plugin downloads them from.
//
//   npm run build:wasm        # dist/zeroperl.wasm, dist/chordpro-lib.tar, wasm/engine.json
//   npm run publish:engine    # this script
//
// The release is tagged with engine.json's `tag` (e.g. engine-6.050.7-e71e4b1b), is not marked
// as "latest" (Obsidian's plugin releases stay the latest ones) and is created only once per
// engine build. Plugin releases embed engine.json, so publish the engine before (or together
// with) the first plugin release that uses a new engine.json. Needs the GitHub CLI (gh), logged in.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, "..", "dist");
const engine = JSON.parse(fs.readFileSync(path.join(here, "engine.json"), "utf8"));
const gh = (...args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const files = Object.entries(engine.files).map(([name, info]) => {
	const file = path.join(dist, name);
	if (!fs.existsSync(file)) throw new Error(`${file} missing: run npm run build:wasm`);
	const data = fs.readFileSync(file);
	const sha = crypto.createHash("sha256").update(data).digest("hex");
	if (data.length !== info.size || sha !== info.sha256) throw new Error(`${name} doesn't match wasm/engine.json: run npm run build:wasm again`);
	return file;
});

let existing = null;
try {
	existing = JSON.parse(gh("release", "view", engine.tag, "--json", "assets"));
} catch {
	// no such release yet
}
if (existing) {
	const names = existing.assets.map((a) => a.name);
	const missing = Object.keys(engine.files).filter((f) => !names.includes(f));
	if (!missing.length) {
		console.log(`release ${engine.tag} already has both files, nothing to do`);
		process.exit(0);
	}
	gh("release", "upload", engine.tag, ...files.filter((f) => missing.includes(path.basename(f))));
	console.log(`uploaded ${missing.join(", ")} to ${engine.tag}`);
	process.exit(0);
}

const notes = [
	`PDF engine for ChordPro Songs: ChordPro ${engine.chordpro} running in zeroperl ${engine.zeroperl} (Perl compiled to WebAssembly).`,
	"",
	"The plugin downloads these two files into its folder the first time you export a PDF with the built-in engine, after asking you, and checks them against these SHA-256 hashes:",
	"",
	...Object.entries(engine.files).map(([f, i]) => `- \`${f}\`: ${i.size} bytes, \`${i.sha256}\``),
	"",
	"License texts of everything inside are in `licenses/` in `chordpro-lib.tar`; see THIRD_PARTY_NOTICES.md in the repository.",
].join("\n");
gh("release", "create", engine.tag, ...files, "--title", `PDF engine ${engine.tag.replace(/^engine-/, "")}`, "--notes", notes, "--latest=false");
console.log(`created release ${engine.tag}`);
