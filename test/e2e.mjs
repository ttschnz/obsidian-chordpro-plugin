// End-to-end test of the plugin inside a real (isolated) Obsidian.
// Run: OBSIDIAN_HARNESS_TMP=<dir> node test/e2e.mjs [--keep] [--shots <dir>]  (after npm run build)
// Uses a temporary vault with a copy of a few songs; never touches the real vault.
import { cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { launchObsidian } from "./harness.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const shots = args.includes("--shots") ? args[args.indexOf("--shots") + 1] : null;
if (shots) mkdirSync(shots, { recursive: true });

const vault = mkdtempSync(join(tmpdir(), "cp-vault-"));
mkdirSync(join(vault, "songs", "test"), { recursive: true });
mkdirSync(join(vault, "comments"));
cpSync(join(here, "fixtures", "songs", "amazing-grace.cho"), join(vault, "songs", "test", "02_Amazing Grace.cho"));
const SONG = "songs/test/01_Grünes Land.cho";
const ORIGINAL = "{title: Grünes Land}\n{start_of_verse}\n[G]Grünes das [D]Land,\ndas gepflügt [Bm]wird,\n{end_of_verse}\n";
writeFileSync(join(vault, SONG), ORIGINAL);
const disk = (p) => readFileSync(join(vault, p), "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ob = await launchObsidian({ vaultDir: vault, pluginId: "chordpro-songs", pluginDir: join(here, "..", "dist") });
const { js, cdp, waitFor } = ob;
const shot = async (name) => { if (shots) await ob.screenshot(join(shots, name + ".png")); };
const V = `app.workspace.getLeavesOfType("chordpro-song").map((l) => l.view).find((v) => v.file?.path === ${JSON.stringify(SONG)})`;
const rect = (sel) => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) throw new Error("missing " + ${JSON.stringify(sel)}); const r = e.getBoundingClientRect(); return {x: r.left + r.width / 2, y: r.top + r.height / 2}; })()`);
const mouse = (type, x, y, buttons = 1) => cdp("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: type === "mouseMoved" ? 0 : 1 });
const click = async (x, y) => { await mouse("mousePressed", x, y); await mouse("mouseReleased", x, y, 0); };
async function key(k, mods = 0) {
  const vk = { ArrowLeft: 37, ArrowRight: 39, ArrowUp: 38, ArrowDown: 40, Delete: 46, Enter: 13, Escape: 27, Tab: 9 }[k] ?? k.toUpperCase().charCodeAt(0);
  const code = k.length === 1 ? "Key" + k.toUpperCase() : k;
  await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers: mods, text: k === "Enter" ? "\r" : undefined });
  await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers: mods });
}
const text = () => js(`${V}.getViewData()`);
const saved = (expect, label) => waitFor(async () => { await js(`${V}.save()`); return disk(SONG) === expect || (expect instanceof RegExp && expect.test(disk(SONG))); }, label);

let failed = false;
try {
  // ---- comments before the first section read like the artist line; later ones stay highlighted
  writeFileSync(join(vault, "comments/Comments.cho"), "{title: Comments}\n{artist: A}\n{comment: Translation: B}\n\n{start_of_verse}\n{comment: twice}\n[*(to Bridge:][G][*)]La la\n{end_of_verse}\n");
  await waitFor(() => js(`!!app.vault.getAbstractFileByPath("comments/Comments.cho")`), "comments song indexed");
  await js(`app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath("comments/Comments.cho"))`);
  await waitFor(() => js(`document.querySelectorAll(".cp-mode-view .cp-meta").length === 2`), "header comment rendered as meta");
  assert.equal(await js(`[...document.querySelectorAll(".cp-mode-view .cp-meta")].map((e) => e.textContent).join("|")`), "Artist: A|Translation: B");
  assert.equal(await js(`[...document.querySelectorAll(".cp-mode-view .cp-comment")].map((e) => e.textContent).join("|")`), "twice");
  assert.equal(await js(`[...document.querySelectorAll(".cp-mode-view .cp-chord")].map((e) => e.textContent).join("|")`), "(to Bridge:|G|)");
  assert.equal(await js(`document.querySelectorAll(".cp-mode-view .cp-annotation").length`), 2);
  console.log("✓ header comments render as metadata, body comments as comments; annotations without the asterisk");

  // ---- song text search: finds lyrics across chords, opens the song at that line
  await js(`app.commands.executeCommandById("chordpro-songs:search-text")`);
  await waitFor(() => js(`!!document.querySelector(".prompt-input")`), "search modal");
  await js(`(() => { const i = document.querySelector(".prompt-input"); i.value = "was blind but now"; i.dispatchEvent(new Event("input")); })()`);
  await waitFor(() => js(`document.querySelector(".suggestion-item.is-selected .cp-search-title")?.textContent === "Amazing Grace"`), "search hit");
  assert.equal(await js(`document.querySelector(".suggestion-item.is-selected .cp-search-line").textContent`), "Was blind, but now I see");
  await key("Enter");
  await waitFor(() => js(`app.workspace.getActiveFile()?.name === "02_Amazing Grace.cho" && !!document.querySelector(".cp-line.cp-found")`), "song opened at the hit");
  assert.equal(await js(`document.querySelector(".cp-line.cp-found").textContent.replace(/\\s+/g, "")`), "WasEmblind,butDnowIGsee"); // lyrics and chords of the line
  // only the songs folder is searched: comments/Comments.cho is outside it
  await js(`app.commands.executeCommandById("chordpro-songs:search-text")`);
  await waitFor(() => js(`!!document.querySelector(".prompt-input")`), "search modal again");
  await js(`(() => { const i = document.querySelector(".prompt-input"); i.value = "Translation"; i.dispatchEvent(new Event("input")); })()`);
  await waitFor(() => js(`document.querySelector(".prompt .suggestion-empty")?.textContent.includes("“songs”")`), "nothing found outside the songs folder");
  await key("Escape");
  console.log("✓ search song text, only in the songs folder");

  // ---- opening: registered extension, default reading view
  await js(`app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(${JSON.stringify(SONG)}))`);
  await waitFor(() => js(`!!${V} && document.querySelectorAll(".cp-mode-view .cp-chord").length === 3`), "song opens in reading view");
  assert.equal(await js(`${V}.mode`), "view");
  assert.equal(await js(`app.viewRegistry.getTypeByExtension("cho")`), "chordpro-song", ".cho registered");
  await js(`app.workspace.getLeavesOfType("file-explorer")[0]?.view.revealInFolder(app.vault.getAbstractFileByPath(${JSON.stringify(SONG)}))`);
  await waitFor(() => js(`[...document.querySelectorAll(".nav-file-title")].some((e) => e.textContent.includes("Grünes"))`), ".cho shown in file explorer");
  await shot("01-view");
  console.log("✓ .cho opens in reading view, listed in file explorer");

  // ---- reading view is display only: clicks do nothing, transposition doesn't touch the file
  let p = await rect(".cp-mode-view .cp-line .cp-chord");
  await click(p.x, p.y);
  assert.equal(await js(`!!document.querySelector(".cp-pop:not([style*='none'])") && getComputedStyle(document.querySelector(".cp-pop")).display !== "none"`), false);
  await js(`${V}.setViewOffset(3)`); // G → Bb
  await waitFor(() => js(`document.querySelector(".cp-mode-view .cp-chord b").textContent === "Bb"`), "view transposed");
  await shot("02-view-transposed");
  await sleep(500);
  assert.equal(disk(SONG), ORIGINAL, "file unchanged by view transposition");
  assert.equal(await js(`app.plugins.plugins["chordpro-songs"].settings.viewTranspose[${JSON.stringify(SONG)}]`), 3);
  await js(`${V}.setViewOffset(0)`);
  console.log("✓ reading view: clicks inert, transposition display-only");

  // ---- chord numbers: counted from the key, the same when transposed, in the reading view and in chord editing
  const chordsShown = () => js(`[...document.querySelectorAll(".cp-chord b")].map((e) => e.innerHTML).join(" ")`);
  const numbersToggle = `[...document.querySelectorAll(".cp-toggle")].find((l) => l.textContent.includes("Numbers"))`;
  const lineHeight = () => js(`document.querySelector(".cp-mode-view .cp-line").getBoundingClientRect().height`);
  assert.equal(await chordsShown(), "G D Bm");
  const plainHeight = await lineHeight();
  await js(`${numbersToggle}.querySelector("input").click()`);
  await waitFor(async () => (await chordsShown()) === "1 5 3-", "chord numbers");
  await js(`${V}.setViewOffset(3)`);
  assert.equal(await chordsShown(), "1 5 3-", "the same in another key");
  assert.match(await js(`document.querySelector(".cp-toolbar .cp-label").textContent`), /^B♭ major$/, "the toolbar names the key");
  await js(`${V}.setViewOffset(0)`);
  await js(`${V}.setViewData(${JSON.stringify(ORIGINAL.replace("[D]", "[D7/F#]"))}, false)`);
  assert.equal(await chordsShown(), "1 5<sup>7</sup>/7 3-");
  assert.equal(await lineHeight(), plainHeight, "raised numbers don't change the line height");
  await shot("02-view-numbers");
  // minor keys count from the relative major, and the toolbar says so
  const keyInfo = () => js(`[...document.querySelectorAll(".cp-toolbar .cp-group:first-child > .cp-label, .cp-toolbar .cp-group:first-child > .cp-muted")].map((e) => e.textContent).join(" ")`);
  assert.equal(await keyInfo(), "G major (Guessed)");
  await js(`${V}.setViewData(${JSON.stringify("{key: Bm}\n" + ORIGINAL)}, false)`);
  assert.equal(await chordsShown(), "4 1 6-");
  assert.equal(await keyInfo(), "B minor (1 = D)");
  await js(`${V}.setViewData(${JSON.stringify(ORIGINAL)}, false)`);
  // the same setting in chord editing, with its own toggle; the command works in both, not in source mode
  await js(`${V}.setMode("edit")`);
  assert.equal(await chordsShown(), "1 5 3-", "numbers in chord editing");
  assert.equal(await js(`${numbersToggle}.querySelector("input").checked`), true);
  await js(`${numbersToggle}.querySelector("input").click()`);
  assert.equal(await chordsShown(), "G D Bm");
  const numbersCommand = () => js(`(app.workspace.setActiveLeaf(${V}.leaf), app.commands.executeCommandById("chordpro-songs:toggle-numbers"))`);
  await numbersCommand();
  assert.equal(await chordsShown(), "1 5 3-", "command in chord editing");
  await js(`${V}.setMode("source")`);
  await numbersCommand();
  assert.equal(await js(`app.plugins.plugins["chordpro-songs"].settings.numbers`), true, "no command in source mode");
  assert.ok((await js(`document.querySelector(".cp-source .cm-content").textContent`)).includes("[Bm]wird"), "source mode shows the names");
  await js(`${V}.setMode("view")`);
  assert.equal(await chordsShown(), "1 5 3-");
  await numbersCommand();
  assert.equal(await chordsShown(), "G D Bm", "command in the reading view");
  assert.equal(await js(`app.plugins.plugins["chordpro-songs"].settings.numbers`), false);
  await js(`${V}.save()`);
  assert.equal(disk(SONG), ORIGINAL, "file unchanged by chord numbers");
  console.log("✓ chord numbers in the reading view and in chord editing");

  // ---- text size: zoom buttons and reset
  const zoomLabel = () => js(`document.querySelector(".cp-toolbar .cp-zoom-reset")?.textContent`);
  await js(`app.plugins.plugins["chordpro-songs"].settings.viewFontSize = 20; ${V}.refresh()`);
  assert.equal(await zoomLabel(), "100%");
  assert.equal(await js(`document.querySelector(".cp-toolbar .cp-zoom-reset").disabled`), true, "reset off at 100%");
  await js(`document.querySelector('.cp-toolbar button[aria-label="Larger text"]').click()`);
  await waitFor(async () => (await zoomLabel()) === "110%", "zoomed in");
  assert.equal(await js(`getComputedStyle(${V}.songEl).fontSize`), "22px");
  await js(`document.querySelector(".cp-toolbar .cp-zoom-reset").click()`);
  await waitFor(async () => (await zoomLabel()) === "100%", "zoom reset");
  assert.equal(await js(`app.plugins.plugins["chordpro-songs"].settings.viewFontSize`), 20);
  assert.equal(await js(`getComputedStyle(${V}.songEl).fontSize`), "20px");
  console.log("✓ text size: zoom and reset");

  // ---- edit mode: click a letter to add a chord
  await js(`${V}.setMode("edit")`);
  await waitFor(() => js(`!!document.querySelector(".cp-mode-edit .cp-ch")`), "edit mode");
  p = await rect(`.cp-line[data-li="3"] .cp-ch[data-pos="4"]`);
  await click(p.x, p.y);
  await waitFor(() => js(`getComputedStyle(document.querySelector(".cp-pop")).display !== "none"`), "popover");
  // a click outside the song and the popover closes it
  const out = await js(`(() => { const r = document.querySelector(".cp-mode-edit .cp-scroll").getBoundingClientRect(); return { x: r.left + 40, y: r.bottom - 40 }; })()`);
  await click(out.x, out.y);
  await waitFor(() => js(`getComputedStyle(document.querySelector(".cp-pop")).display === "none"`), "popover closed by outside click");
  await click(p.x, p.y);
  await waitFor(() => js(`getComputedStyle(document.querySelector(".cp-pop")).display !== "none"`), "popover again");
  await js(`document.querySelector(".cp-pop input").value = ""`);
  await cdp("Input.insertText", { text: "Em" });
  await key("Enter");
  await waitFor(async () => /das \[Em\]gepflügt \[Bm\]wird,/.test(await text()), "chord added");
  await shot("03-edit-added");
  console.log("✓ edit: click adds chord");

  // ---- keyboard: new chord selected; next word then one letter back
  await key("ArrowRight", 8);
  await key("ArrowLeft");
  assert.match(await text(), /das gepflügt\[Em\] \[Bm\]wird,/);
  console.log("✓ edit: keyboard move");

  // ---- selection toolbar buttons (what you use on a phone)
  await waitFor(() => js(`getComputedStyle(document.querySelector(".cp-selbar")).display !== "none"`), "selection toolbar");
  p = await rect(`.cp-selbar button[aria-label^="One letter left"]`);
  await click(p.x, p.y);
  assert.match(await text(), /das gepflüg\[Em\]t \[Bm\]wird,/);
  await shot("04-edit-selbar");
  console.log("✓ edit: selection toolbar");

  // ---- drag D in line 1 onto the W
  const from = await rect(`.cp-chord[data-li="2"][data-ci="1"]`);
  const to = await rect(`.cp-line[data-li="2"] .cp-ch[data-pos="0"]`);
  await mouse("mousePressed", from.x, from.y);
  for (let i = 1; i <= 6; i++) await mouse("mouseMoved", from.x + ((to.x - from.x) * i) / 6, from.y + ((to.y - from.y) * i) / 6);
  await mouse("mouseReleased", to.x, to.y, 0);
  assert.match(await text(), /^\[G\]\[D\]Grünes das Land,$/m);
  console.log("✓ edit: drag moves chord");

  // ---- rename (Enter) and delete
  await key("Enter");
  await waitFor(() => js(`document.querySelector(".cp-pop input").value === "D"`), "rename popover");
  await js(`document.querySelector(".cp-pop input").value = ""`);
  await cdp("Input.insertText", { text: "A7" });
  await key("Enter");
  assert.match(await text(), /^\[G\]\[A7\]Grünes/m);
  p = await rect(`.cp-chord[data-li="2"][data-ci="0"]`);
  await click(p.x, p.y);
  await key("Delete");
  assert.match(await text(), /^\[A7\]Grünes/m);
  console.log("✓ edit: rename and delete");

  // ---- undo / redo, then save to disk
  await key("z", 2);
  assert.match(await text(), /^\[G\]\[A7\]Grünes/m);
  await key("z", 2 | 8);
  assert.match(await text(), /^\[A7\]Grünes/m);
  await saved(/^\[A7\]Grünes das Land,\ndas gepflüg\[Em\]t \[Bm\]wird,$/m, "edit saved to file");
  console.log("✓ edit: undo/redo, saved to file");

  // ---- chord tones / German names / key signature
  await js(`(() => { const t = [...document.querySelectorAll(".cp-toggle")].find((l) => l.textContent.includes("Chord tones")); t.querySelector("input").click(); })()`);
  await waitFor(() => js(`document.querySelector('.cp-chord[data-li="2"] .cp-tones')?.textContent === "A C♯ E G"`), "tones");
  await js(`(() => { const t = [...document.querySelectorAll(".cp-toggle")].find((l) => l.textContent.includes("German")); t.querySelector("input").click(); })()`);
  await waitFor(() => js(`document.querySelector('.cp-chord[data-li="2"] .cp-tones')?.textContent === "A Cis E G"`), "german tones");
  // the chords too, not only their tones: A7 | Em Bm
  const labels = () => js(`[...document.querySelectorAll(".cp-chord b")].map((e) => e.textContent).join(" ")`);
  assert.equal(await labels(), "A7 Em Hm");
  assert.match(await text(), /\[Bm\]wird/, "file keeps the English name");
  await shot("05-edit-tones-german");
  // … and the selection bar and the popover, which then reads German names: "Hm" unchanged stays Bm, "B" is Bb, "H" is B
  const rename = async (shown, typed) => {
    await js(`(() => { ${V}.select(3, 1); ${V}.openPop({ mode: "edit", li: 3, ci: 1 }); })()`);
    assert.equal(await js(`document.querySelector(".cp-selbar-label").textContent`), shown);
    assert.equal(await js(`document.querySelector(".cp-pop input[type=text]").value`), shown);
    if (typed) { await js(`document.querySelector(".cp-pop input[type=text]").value = ""`); await cdp("Input.insertText", { text: typed }); }
    await key("Enter");
    return /\[([^\]]*)\]wird/.exec(await text())[1];
  };
  assert.equal(await rename("Hm"), "Bm");
  assert.equal(await rename("Hm", "B"), "Bb");
  assert.equal(await rename("B", "H"), "B");
  assert.equal(await rename("H"), "B");
  assert.equal(await rename("H", "Hm"), "Bm");
  await js(`${V}.openPop({ mode: "edit", li: 3, ci: 1 })`);
  assert.equal(await js(`[...document.querySelectorAll(".cp-pop-palette button")].map((b) => b.textContent).sort().join(" ")`), "A7 Em Hm");
  assert.equal(await js(`getComputedStyle(document.querySelector(".cp-pop-german")).display`), "none");
  await js(`${V}.closePop()`);
  await js(`(() => { for (const n of ["German", "Chord tones"]) [...document.querySelectorAll(".cp-toggle")].find((l) => l.textContent.includes(n)).querySelector("input").click(); })()`);
  assert.equal(await labels(), "A7 Em Bm");
  // English display with the popover's "German names" ticked: the field follows the checkbox, an unchanged chord stays
  await js(`${V}.openPop({ mode: "edit", li: 3, ci: 1 })`);
  await js(`document.querySelector(".cp-pop-german input").click()`);
  assert.equal(await js(`document.querySelector(".cp-pop input[type=text]").value`), "Hm");
  await key("Enter");
  assert.match(await text(), /\[Bm\]wird/);
  await js(`${V}.openPop({ mode: "edit", li: 3, ci: 1 })`);
  await js(`document.querySelector(".cp-pop-german input").click()`);
  assert.equal(await js(`document.querySelector(".cp-pop input[type=text]").value`), "Bm");
  await js(`${V}.closePop()`);
  console.log("✓ chord tones, German names");

  // ---- transpose the file (edit mode): A7/Em/Bm, guessed A → Bb
  await js(`${V}.transposeFile(${V}.currentKey().key && { tonic: { letter: "B", acc: -1 }, minor: false })`);
  await saved(/^\[Bb7\]Grünes das Land,\ndas gepflüg\[Fm\]t \[Cm\]wird,$/m, "file transposed");
  console.log("✓ edit: transpose writes the file");

  // ---- source mode: CodeMirror with the ChordPro text; edits are saved
  await js(`${V}.setMode("source")`);
  await waitFor(() => js(`!!document.querySelector(".cp-source .cm-content") && document.querySelector(".cp-source .cm-content").textContent.includes("Grünes")`), "source editor");
  assert.ok(await js(`!!document.querySelector(".cp-src-chord")`), "chords highlighted");
  await js(`(() => { const v = ${V}.src.view; v.dispatch({ changes: { from: v.state.doc.length, insert: "{comment: Ende}\\n" } }); })()`);
  await saved(/\{comment: Ende\}\n$/, "source edit saved");
  await shot("06-source");
  await js(`${V}.setMode("edit")`);
  await key("z", 2); // the source edit is one undo step in the chord editor
  assert.ok(!(await text()).includes("{comment: Ende}"));
  console.log("✓ source mode edits, undo across modes");

  // ---- new song from pasted text
  await js(`app.commands.executeCommandById("chordpro-songs:new-song")`);
  await waitFor(() => js(`!!document.querySelector(".cp-new-modal")`), "new song modal");
  await js(`(() => {
    const m = document.querySelector(".cp-new-modal");
    const inputs = m.querySelectorAll("input[type=text]");
    const set = (e, v) => { e.value = v; e.dispatchEvent(new Event("input")); };
    set(inputs[0], "Test Lied");
    set(m.querySelector("textarea"), "Refrain:\\nG     D\\nHallo Welt\\n\\nzweite Strophe");
  })()`);
  assert.equal(await js(`document.querySelectorAll(".cp-new-modal input[type=text]")[2].value`), "03_Test Lied.cho");
  await js(`[...document.querySelectorAll(".cp-new-modal button")].find((b) => b.textContent === "Create").click()`);
  await waitFor(() => existsSync(join(vault, "songs/test/03_Test Lied.cho")) && disk("songs/test/03_Test Lied.cho").length > 0, "new song file");
  assert.equal(disk("songs/test/03_Test Lied.cho"),
    "{title: Test Lied}\n{start_of_chorus}\n[G]Hallo [D]Welt\n{end_of_chorus}\n\n{start_of_verse}\nzweite Strophe\n{end_of_verse}\n");
  await waitFor(() => js(`app.workspace.getActiveFile()?.name === "03_Test Lied.cho" && app.workspace.activeLeaf.view.mode === "edit"`), "new song opened in edit mode");
  console.log("✓ new song");

  // ---- PDF export (desktop), with the built-in engine from dist/ (npm run build:wasm)
  const engineFiles = ["zeroperl.wasm", "chordpro-lib.tar"];
  if (engineFiles.every((f) => existsSync(join(here, "..", "dist", f)))) {
    for (const f of engineFiles) cpSync(join(here, "..", "dist", f), join(vault, ".obsidian", "plugins", "chordpro-songs", f));
    await js(`app.commands.executeCommandById("chordpro-songs:export-pdf")`);
    await waitFor(() => existsSync(join(vault, "pdf", "03_Test Lied.pdf")), "pdf exported", 30000);
    assert.ok(readFileSync(join(vault, "pdf", "03_Test Lied.pdf")).subarray(0, 4).toString() === "%PDF");
    console.log("✓ PDF export");
  } else console.log("(engine not built, PDF export skipped: npm run build:wasm)");

  // ---- phone layout (emulated)
  await js(`app.emulateMobile(true)`).catch(() => {}); // reloads the window
  await sleep(1500);
  await waitFor(() => js(`document.body.classList.contains("is-mobile") && app.workspace.layoutReady && !!app.plugins.plugins["chordpro-songs"]`), "mobile layout");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await js(`app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath("songs/test/02_Amazing Grace.cho"))`);
  await waitFor(() => js(`!!document.querySelector(".cp-mode-view .cp-chord")`), "song on phone");
  await sleep(500);
  await shot("07-mobile-view");
  const v2 = `app.workspace.getLeavesOfType("chordpro-song").map((l) => l.view).find((v) => v.file?.name === "02_Amazing Grace.cho")`;
  await js(`${v2}.setMode("edit")`);
  await sleep(300);
  p = await rect(`.cp-mode-edit .cp-chord[data-li="6"][data-ci="0"]`);
  await click(p.x, p.y);
  await sleep(300);
  await shot("08-mobile-edit");
  assert.ok(await js(`getComputedStyle(document.querySelector(".cp-selbar")).display !== "none"`), "selection toolbar on mobile");
  console.log("✓ mobile emulation");

  const errs = ob.errors.filter((e) => /chordpro|cp-|plugin:chordpro/i.test(e));
  assert.deepEqual(errs, [], "plugin errors in console");
  console.log("all Obsidian e2e tests passed");
} catch (e) {
  failed = true;
  console.error("FAILED:", e.message);
  console.error("console errors:", ob.errors.slice(-10));
  await shot("zz-failure").catch(() => {});
} finally {
  await ob.close();
  if (!args.includes("--keep")) rmSync(vault, { recursive: true, force: true });
  else console.log("vault kept at", vault);
}
process.exit(failed ? 1 : 0);
