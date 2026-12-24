// The plugin's text follows Obsidian's language: a real (isolated) Obsidian set to German.
// Run: OBSIDIAN_HARNESS_TMP=<dir> node test/e2e-language.mjs [--shots <dir>] [--list]  (after npm run build)
// Walks through all parts of the UI and checks that no text of src/i18n/en.ts is left on screen.
// --list prints every text found, by place.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { launchObsidian } from "./harness.mjs";
import { en } from "../src/i18n/en.ts";
import { de } from "../src/i18n/de.ts";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const list = args.includes("--list");
const shots = args.includes("--shots") ? args[args.indexOf("--shots") + 1] : null;
if (shots) mkdirSync(shots, { recursive: true });

const vault = mkdtempSync(join(tmpdir(), "cp-lang-"));
mkdirSync(join(vault, "songs"));
writeFileSync(join(vault, "songs", "a.cho"), [
  "{title: Xyz}", "{artist: Qq}", "{composer: Qq}", "{lyricist: Qq}", "{copyright: Qq}", "{year: 1}", "{capo: 2}", "{tempo: 3}", "{time: 3/4}", "{duration: 4}", "{meta: arranger Qq}", "",
  "{start_of_verse}", "[A/C#]xx [B]xx [Bridge]xx", "{end_of_verse}", "{start_of_chorus}", "[E/D]xx", "{end_of_chorus}",
  "{start_of_bridge}", "[E]xx", "{end_of_bridge}", "{start_of_tab}", "--1--", "{end_of_tab}", "{start_of_grid}", "| A |", "{end_of_grid}", ""].join("\n"));

const EN = new Set(Object.values(en).flatMap((g) => Object.values(g)).filter((t) => typeof t === "string"));
for (const t of Object.values(de).flatMap((g) => Object.values(g))) EN.delete(t); // the same in both

const ob = await launchObsidian({ vaultDir: vault, pluginId: "chordpro-songs", pluginDir: join(here, "..", "dist") });
const { js, waitFor } = ob;
const V = `app.workspace.getLeavesOfType("chordpro-song")[0].view`;
const seen = [];
/** All text and tooltips below the elements matching `sel` (English left over is an error). */
async function texts(place, sel) {
  const found = await js(`(() => {
    const out = [];
    for (const root of ${sel}) for (const e of [root, ...root.querySelectorAll("*")]) {
      for (const n of e.childNodes) if (n.nodeType === 3 && n.data.trim() && e.tagName !== "STYLE") out.push(n.data.trim());
      for (const a of ["aria-label", "title", "placeholder", "label"]) if (e.getAttribute(a)?.trim()) out.push(e.getAttribute(a).trim());
    }
    return [...new Set(out)]; })()`);
  if (list) console.log(`${place}:\n  ${found.join("\n  ")}`);
  assert.ok(found.length, `${place}: text found`);
  assert.deepEqual(found.filter((t) => EN.has(t)), [], `${place}: English left`);
  seen.push(...found);
  return found;
}
const has = (found, ...expected) => { for (const t of expected) assert.ok(found.includes(t), `“${t}” not in: ${found.join(" | ")}`); };
const shot = async (name) => { if (shots) await ob.screenshot(join(shots, name + ".png")); };
const command = (id) => js(`app.commands.executeCommandById("chordpro-songs:${id}")`);
const closeModal = async () => { await js(`document.querySelector(".modal-container .modal-close-button, .modal-bg")?.click()`); await waitFor(() => js(`!document.querySelector(".modal-container")`), "dialog closed"); };

let failed = false;
try {
  assert.equal(await js(`app.commands.commands["chordpro-songs:new-song"].name`), "ChordPro Songs: New song", "English by default");
  await js(`localStorage.setItem("language", "de")`);
  await ob.reload();
  await waitFor(() => js(`!!app.plugins.plugins["chordpro-songs"]?._loaded`), "plugin loaded in German");

  const commands = await js(`Object.values(app.commands.commands).filter((c) => c.id.startsWith("chordpro-songs:")).map((c) => c.name.replace(/^ChordPro Songs: /, ""))`);
  assert.deepEqual(commands.sort(), Object.values(de.commands).sort(), "commands");
  assert.ok(await js(`!!document.querySelector('.side-dock-ribbon-action[aria-label="Liedtext suchen"]')`), "ribbon button");
  const menu = (path) => js(`(() => { const titles = []; const item = new Proxy({}, { get: (_, k) => (v) => { if (k === "setTitle") titles.push(v); return item; } });
    const menu = new Proxy({}, { get: (_, k) => (fn) => { if (k === "addItem") fn(item); return menu; } });
    app.workspace.trigger("file-menu", menu, app.vault.getAbstractFileByPath(${JSON.stringify(path)}), "test"); return titles; })()`);
  has(await menu("songs"), "Neues Lied", "Lieder als PDF-Liederbuch exportieren");
  has(await menu("songs/a.cho"), "Als PDF exportieren");
  console.log("✓ commands, ribbon and context menus");

  const LEAF = `[${V}.containerEl.querySelector(".view-actions"), ${V}.contentEl]`;
  await js(`app.plugins.plugins["chordpro-songs"].settings.tones = true; app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath("songs/a.cho"))`);
  await waitFor(() => js(`!!document.querySelector(".cp-mode-view .cp-chord")`), "song open");
  let t = await texts("reading view", LEAF);
  has(t, "Interpret: Qq", "Takt: 3/4", "Arrangement: Qq", "Strophe 1", "Refrain", "Tabulatur", "Akkordraster", "Spielen in", "E-Dur (Original)", "Akkordtöne", "Spalten", "Deutsche Akkorde", "Stufen", "Vollbild", "Akkorde bearbeiten",
    "E-Dur: 4 Kreuze – klicken für Bassschlüssel", "Basston (gehört zum Akkord)", "Basston (gehört nicht zum Akkord)");
  await shot("de-view");
  await js(`${V}.setViewOffset(-2)`);
  has(await texts("reading view, transposed", LEAF), "D-Dur", "(notiert in E-Dur)", "Original");
  await js(`${V}.setViewOffset(0)`);
  await js(`${V}.setMode("edit"); ${V}.openPop({ mode: "edit", li: 13, ci: 0 })`);
  t = await texts("chord editing", LEAF);
  has(t, "Tonart", "Transponieren", "Vermutet, speichern", "Dur", "Moll", "Ändern", "Entfernen", "Rückgängig (Strg+Z)", "Leseansicht", "Quelltext", "Sieht nicht wie ein Akkordname aus", "Akkord ändern (Eingabe)", "Akkord, z. B. Em", "Stufen", de.view.numbersTip);
  await shot("de-edit");
  await js(`${V}.openPop({ mode: "add", li: 13, pos: 1 })`);
  has(await texts("adding a chord", `[${V}.popChordEl]`), "Hinzufügen", "Abbrechen", "Cursor einen Buchstaben nach links", "Cursor einen Buchstaben nach rechts");
  await js(`${V}.openPop({ mode: "text", li: 13 })`);
  has(await texts("editing lyrics", `[${V}.popTextEl]`), "Liedtext dieser Zeile", "Fertig", "Abbrechen");
  await js(`${V}.cancelPop()`);
  // dragging a chord, with the mouse and on a touch screen: moved a little, then back
  const at = await js(`(() => { const r = document.querySelector('.cp-chord[data-li="13"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 5 }; })()`);
  const dragging = `document.querySelectorAll(".cp-dropbar, .cp-ghost")`;
  const mouse = (type, dx, buttons) => ob.cdp("Input.dispatchMouseEvent", { type, x: at.x + dx, y: at.y, button: "left", buttons, clickCount: type === "mouseMoved" ? 0 : 1 });
  await mouse("mousePressed", 0, 1);
  await mouse("mouseMoved", 20, 1);
  has(await texts("dragging, mouse", dragging), "Zum Abbrechen hier loslassen oder Esc drücken");
  await mouse("mouseMoved", 0, 1);
  await mouse("mouseReleased", 0, 0);
  const touch = (type, dx) => ob.cdp("Input.dispatchTouchEvent", { type, touchPoints: dx === undefined ? [] : [{ x: at.x + dx, y: at.y }] });
  await touch("touchStart", 0);
  await touch("touchMove", 20);
  await touch("touchMove", 0);
  await waitFor(() => js(`!!document.querySelector(".cp-loupe-home")`), "loupe over the shadow");
  has(await texts("dragging, touch", dragging), "Zum Abbrechen hier loslassen", "Bleibt hier");
  await touch("touchEnd");
  await js(`${V}.closePop(); ${V}.transposeFile({ tonic: { letter: "G", acc: 0 }, minor: false })`);
  has(await texts("notice", `document.querySelectorAll(".notice")`), "Transponiert nach G-Dur");
  await js(`${V}.undo(); ${V}.setMode("source")`);
  has(await texts("source mode", `[${V}.containerEl.querySelector(".view-actions")]`), "Akkordbearbeitung");
  await js(`${V}.setMode("view")`);
  console.log("✓ song view: reading view, chord editing, source");

  await command("new-song");
  await waitFor(() => js(`!!document.querySelector(".cp-new-modal")`), "new song dialog");
  assert.equal(await js(`document.querySelectorAll(".cp-new-modal input[type=text]")[2].value`), "01_Neues Lied.cho");
  await js(`(() => { const i = document.querySelectorAll(".cp-new-modal input[type=text]")[2]; i.value = ""; i.dispatchEvent(new Event("input")); [...document.querySelectorAll(".cp-new-modal button")].find((b) => b.textContent === "Erstellen").click(); })()`);
  has(await texts("new song", `document.querySelectorAll(".cp-new-modal .modal-title, .cp-new-modal .modal-content")`), "Neues Lied", "Titel", "Ordner", "Dateiname", "Abbrechen", "Gib einen Dateinamen ein (ohne Ordner).");
  await shot("de-new-song");
  await closeModal();
  await command("search-text");
  await waitFor(() => js(`!!document.querySelector(".prompt-input")`), "search");
  await js(`(() => { const i = document.querySelector(".prompt-input"); i.value = "zzzz"; i.dispatchEvent(new Event("input")); })()`);
  await waitFor(() => js(`!!document.querySelector(".prompt .suggestion-empty")`), "nothing found");
  has(await texts("search", `document.querySelectorAll(".prompt")`), "Liedtexte, Titel und Interpreten durchsuchen", "Kein Lied in „songs“ enthält diese Wörter.", "navigieren");
  await closeModal();
  await command("export-pdf"); // the engine isn't installed: asks to download it
  await waitFor(() => js(`!!document.querySelector(".modal-container .modal-title")`), "engine question");
  has(await texts("PDF engine question", `document.querySelectorAll(".modal-container .modal-title, .modal-container .modal-content")`), "PDF-Engine herunterladen?", "Herunterladen", "Abbrechen");
  await closeModal();
  console.log("✓ dialogs and search");

  await js(`app.setting.open(); app.setting.openTabById("chordpro-songs"); true`);
  const TAB = `[app.setting.pluginTabs.find((t) => t.id === "chordpro-songs").containerEl]`;
  await waitFor(() => js(`${TAB}[0].textContent.includes("Nicht installiert")`), "settings");
  const s = de.settings;
  has(await texts("settings", TAB), s.defaultMode, s.modeEdit, s.songsFolder, s.songsFolderDesc, s.columnsDesc, s.tonesDesc, s.germanDesc, s.numbers, s.numbersDesc, s.viewFontSize, s.editFontSize, s.transpositions, s.transpositionsNone,
    s.transpositionsReset, s.properties, s.propertiesDesc, s.pdfHeading, s.engine, s.engineDownload, s.configPathDesc, s.pdfFolderDesc, s.openPdf);
  await shot("de-settings");
  console.log("✓ settings");

  assert.deepEqual(ob.errors.filter((e) => /chordpro|cp-/i.test(e.text ?? "")), []);
  console.log(`all language tests passed (${new Set(seen).size} texts)`);
} catch (e) {
  failed = true;
  console.error("FAILED:", e.message);
  console.error(JSON.stringify(ob.errors.slice(-5)));
  if (shots) await ob.screenshot(join(shots, "zz-failure.png")).catch(() => {});
} finally {
  await ob.close();
  rmSync(vault, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
