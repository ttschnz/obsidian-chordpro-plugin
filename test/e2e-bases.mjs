// End-to-end test: song metadata as properties in Bases, inside a real (isolated) Obsidian.
// Uses a temporary vault with docs/songs.base and a few made-up songs.
// Run: OBSIDIAN_HARNESS_TMP=<dir> npm run test:e2e-bases [-- --shots <dir>]  (after npm run build)
import { cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { launchObsidian } from "./harness.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const shots = args.includes("--shots") ? args[args.indexOf("--shots") + 1] : null;
if (shots) mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const vault = mkdtempSync(join(tmpdir(), "cp-bases-"));
mkdirSync(join(vault, "songs", "a"), { recursive: true });
mkdirSync(join(vault, "songs", "b"), { recursive: true });
cpSync(join(here, "..", "docs", "songs.base"), join(vault, "Songs.base"));
const SONGS = {
  "songs/a/Zebra.cho": "{title: Alpha Song}\n{artist: Alice}\n{key: G}\n{tempo: 72}\n{meta: spotify https://open.spotify.com/track/alpha}\n{meta: tags opener, fast}\n{tag: loose}\n[G]la la\n",
  "songs/a/Beta.cho": "{title: Beta Song}\n{artist: Bob}\n{artist: Dave}\n{key: D}\n[D]la\n",
  "songs/b/Gamma.cho": "{title: Gamma Song}\n{artist: Alice}\n{key: G}\n[G]la\n",
  "songs/b/untitled.cho": "[C]no metadata at all\n",
};
for (const [p, t] of Object.entries(SONGS)) writeFileSync(join(vault, p), t);
writeFileSync(join(vault, "Note.md"), "---\nartist: Carol\n---\nA note, not a song.\n");

const ob = await launchObsidian({ vaultDir: vault, pluginId: "chordpro-songs", pluginDir: join(here, "..", "dist"), width: 1600 });
const { js, waitFor } = ob;
const shot = async (name) => { if (shots) await ob.screenshot(join(shots, name + ".png")); };
const leaf = `app.workspace.getLeavesOfType("bases")[0]`;
const rows = () => js(`[...${leaf}.view.containerEl.querySelectorAll(".bases-tr, .bases-group-heading")].map((r) => r.innerText.replace(/\\s*\\n\\s*/g, " | ").trim()).filter(Boolean)`);
const selectView = async (name) => { await js(`${leaf}.view.controller.selectView(${JSON.stringify(name)})`); await sleep(800); };
const rowsMatch = (expect, label) => waitFor(async () => JSON.stringify(await rows()) === JSON.stringify(expect), label).catch(async (e) => {
  console.error("rows were:", JSON.stringify(await rows(), null, 1)); throw e;
});

let failed = false;
try {
  const P = `app.plugins.plugins["chordpro-songs"].songProperties`;
  await waitFor(() => js(`!!app.plugins.plugins["chordpro-songs"]`), "plugin loaded");
  await sleep(1000);
  assert.equal(await js(`${P}.cache.size`), 0, "no song read before anything asks");
  const fm = (path) => js(`app.metadataCache.getFileCache(app.vault.getAbstractFileByPath(${JSON.stringify(path)}))?.frontmatter`);
  await fm("songs/a/Beta.cho"); // the first call reads the song
  await waitFor(async () => JSON.stringify(await fm("songs/a/Beta.cho")) === JSON.stringify({ title: "Beta Song", artist: ["Bob", "Dave"], key: "D" }), "song read on demand");
  assert.equal((await fm("Note.md")).artist, "Carol", "notes untouched");
  console.log("✓ song metadata answered by metadataCache.getFileCache, read on demand");

  await js(`app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath("Songs.base"))`);
  await waitFor(() => js(`!!${leaf}?.view.controller`), "base opens");
  await selectView("All songs");
  await rowsMatch([
    "Song | Artist | Key | Tempo | Album | Tags | Listen | Folder",
    "Alpha Song | Alice | G | 72 | opener fast | Spotify | songs/a",
    "Beta Song | Bob Dave | D | songs/a",
    "Gamma Song | Alice | G | songs/b",
    "untitled | songs/b",
  ], "All songs table, sorted by title, only songs");
  const links = await js(`[...${leaf}.view.containerEl.querySelectorAll(".bases-td a, .bases-td .internal-link")].map((a) => [a.innerText, a.getAttribute("href") ?? a.dataset.href])`);
  assert.ok(links.some(([t, h]) => t === "Spotify" && h === "https://open.spotify.com/track/alpha"), "Spotify link: " + JSON.stringify(links));
  assert.ok(links.some(([t, h]) => t === "Alpha Song" && /Zebra/.test(h)), "title links to the song: " + JSON.stringify(links));
  assert.ok(links.some(([t]) => t === "opener"), "tags shown as tags");
  await shot("bases-all");
  await js(`[...${leaf}.view.containerEl.querySelectorAll(".bases-td .internal-link")].find((e) => e.innerText === "Beta Song").click()`);
  await waitFor(() => js(`app.workspace.getLeavesOfType("chordpro-song").some((l) => l.view.file?.path === "songs/a/Beta.cho")`), "clicking a title opens the song");
  await js(`app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath("Songs.base"))`);
  await waitFor(() => js(`!!${leaf}?.view.controller`), "base reopens");
  console.log("✓ table: values, lists, numbers, links, title sort");

  await selectView("By artist");
  const byArtist = await rows();
  assert.ok(byArtist.filter((r) => /^Artist \| Alice$/.test(r)).length === 1 && byArtist.includes("Gamma Song | G"), JSON.stringify(byArtist));
  await selectView("With recording");
  await rowsMatch(["Song | Artist | Listen", "Alpha Song | Alice | Spotify"], "filter on note.spotify");
  await selectView("By key");
  const byKey = await rows();
  assert.ok(byKey.indexOf("Key | D") < byKey.indexOf("Key | G") && byKey.includes("Alpha Song | Alice | 72 | songs/a"), JSON.stringify(byKey));
  console.log("✓ group by artist / key, filter by property");

  // editing a song updates the open base
  await selectView("With recording");
  await js(`(async () => { const f = app.vault.getAbstractFileByPath("songs/b/Gamma.cho"); await app.vault.process(f, (t) => t.replace("{key: G}", "{key: G}\\n{meta: spotify https://open.spotify.com/track/gamma}")); })()`);
  await rowsMatch(["Song | Artist | Listen", "Alpha Song | Alice | Spotify", "Gamma Song | Alice | Spotify"], "base refreshes after an edit");
  await js(`app.fileManager.renameFile(app.vault.getAbstractFileByPath("songs/a/Zebra.cho"), "songs/b/Zebra.cho")`);
  await waitFor(() => js(`!!app.metadataCache.getFileCache(app.vault.getAbstractFileByPath("songs/b/Zebra.cho"))?.frontmatter?.spotify`), "rename keeps properties");
  await js(`app.vault.create("songs/b/Delta.cho", "{title: Delta Song}\\n{artist: Erin}\\n{meta: spotify https://open.spotify.com/track/delta}\\n[A]la\\n").then(() => true)`);
  await rowsMatch(["Song | Artist | Listen", "Alpha Song | Alice | Spotify", "Delta Song | Erin | Spotify", "Gamma Song | Alice | Spotify"], "new song appears with its properties");
  console.log("✓ edits, renames and new songs refresh the base");

  // never a YAML block in a song
  await js(`app.fileManager.processFrontMatter(app.vault.getAbstractFileByPath("songs/a/Beta.cho"), (fm) => { fm.x = 1; })`);
  await sleep(300);
  assert.equal(readFileSync(join(vault, "songs/a/Beta.cho"), "utf8"), SONGS["songs/a/Beta.cho"], "processFrontMatter refused for songs");
  await js(`app.fileManager.processFrontMatter(app.vault.getAbstractFileByPath("Note.md"), (fm) => { fm.x = 1; })`);
  await waitFor(() => /\nx: 1\n/.test(readFileSync(join(vault, "Note.md"), "utf8")), "processFrontMatter still works for notes");
  console.log("✓ frontmatter writes refused for songs, kept for notes");

  // song view shows {meta: …}: URL as link
  await js(`app.workspace.getLeaf("tab").openFile(app.vault.getAbstractFileByPath("songs/b/Zebra.cho"))`);
  await waitFor(() => js(`!!document.querySelector(".workspace-leaf.mod-active .cp-meta-link")`), "meta link in song view");
  assert.deepEqual(await js(`(() => { const a = document.querySelector(".workspace-leaf.mod-active .cp-meta-link"); return [a.innerText, a.href]; })()`),
    ["Spotify", "https://open.spotify.com/track/alpha"]);
  // tags only in source mode
  const songText = () => js(`document.querySelector(".workspace-leaf.mod-active .cp-song").innerText`);
  const setMode = (mode) => js(`app.workspace.activeLeaf.view.setMode(${JSON.stringify(mode)})`);
  for (const mode of ["view", "edit"]) {
    await setMode(mode);
    const text = await songText();
    assert.match(text, /Artist: Alice/, mode);
    assert.doesNotMatch(text, /tag|opener|loose/i, mode);
  }
  await setMode("source");
  await waitFor(() => js(`!!document.querySelector(".workspace-leaf.mod-active .cm-content")?.innerText.includes("{meta: tags opener, fast}")`), "tags in source mode");
  await setMode("view");
  await shot("song-view");
  console.log("✓ song view shows meta lines, URLs as links, tags only in source mode");

  // turning the setting off hides the properties again
  await js(`(() => { const p = app.plugins.plugins["chordpro-songs"]; p.settings.properties = false; p.songProperties.announce(); })()`);
  assert.equal(await js(`String(app.metadataCache.getFileCache(app.vault.getAbstractFileByPath("songs/a/Beta.cho"))?.frontmatter)`), "undefined");
  await js(`app.plugins.plugins["chordpro-songs"].settings.properties = true`);
  // unloading restores Obsidian's own functions
  await js(`app.plugins.disablePlugin("chordpro-songs")`);
  assert.equal(await js(`String(app.metadataCache.getFileCache(app.vault.getAbstractFileByPath("songs/a/Beta.cho"))?.frontmatter)`), "undefined");
  assert.equal(await js(`app.metadataCache.getFileCache === Object.getPrototypeOf(app.metadataCache).getFileCache && app.fileManager.processFrontMatter === Object.getPrototypeOf(app.fileManager).processFrontMatter`), true, "originals back");
  console.log("✓ setting off and plugin unload restore normal behaviour");

  const errs = ob.errors.filter((e) => !/ResizeObserver/.test(e.text));
  assert.deepEqual(errs, [], "no page errors");
  console.log("✓ no errors");
} catch (e) {
  failed = true;
  console.error("FAIL", e);
  await shot("failure").catch(() => {});
} finally {
  await ob.close();
}
process.exit(failed ? 1 : 0);
