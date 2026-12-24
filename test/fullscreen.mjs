// Fullscreen: button covers the window, re-layouts the columns, Esc / exit button / command leave it.
// Run: OBSIDIAN_HARNESS_TMP=<dir> node test/fullscreen.mjs [shotdir]
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { launchObsidian } from "./harness.mjs";
import { longSong } from "./fixtures/long-song.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const shots = process.argv[2];
const vault = mkdtempSync(join(tmpdir(), "cp-fs-"));
const song = "long.cho";
mkdirSync(join(vault, "songs"), { recursive: true });
writeFileSync(join(vault, "songs", song), longSong("Long Test Song", 10, 4));
// short lines, as on most sheets: "short" needs two columns at this size, "tiny" fits in one
const shortSong = (title, sections) => [`{title: ${title}}`, "{artist: Test}", "",
  ...Array.from({ length: sections }, (_, i) => [`{start_of_${i % 2 ? "chorus" : "verse"}}`,
    "[G]Walking by the [D]river", "[Em]under silver [C]light", "[G]singing to the [D]morning", "[C]all the [D]way to[G]night", `{end_of_${i % 2 ? "chorus" : "verse"}}`, ""]).flat()].join("\n");
writeFileSync(join(vault, "songs", "short.cho"), shortSong("Short Test Song", 4));
writeFileSync(join(vault, "songs", "tiny.cho"), shortSong("Tiny Test Song", 2));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ob = await launchObsidian({ vaultDir: vault, pluginId: "chordpro-songs", pluginDir: join(here, "..", "dist"), width: 1180, height: 820 });
let failed = false;
try {
  const V = `app.workspace.activeLeaf.view`;
  const st = () => ob.js(`(() => { const v = ${V}, r = v.contentEl.getBoundingClientRect(), s = v.scrollEl;
    return { fs: !!v.fullscreen, real: document.fullscreenElement === v.contentEl, x: r.left, y: r.top, w: r.width, h: r.height, win: [innerWidth, innerHeight],
      toolbar: getComputedStyle(v.toolbarEl).display, fsbar: getComputedStyle(v.fsBarEl).display, scrollH: s.clientHeight, cols: v.songEl.style.getPropertyValue("--cp-cols"),
      colW: v.songEl.style.getPropertyValue("--cp-col-width"), paged: v.paged, left: s.scrollLeft, step: v.colStep, page: v.fsPagerLabel?.textContent }; })()`);
  const click = async (sel) => {
    const p = await ob.js(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    for (const type of ["mousePressed", "mouseReleased"]) await ob.cdp("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, button: "left", clickCount: 1 });
    await sleep(700);
  };
  const key = async (k) => { for (const type of ["keyDown", "keyUp"]) await ob.cdp("Input.dispatchKeyEvent", { type, key: k, code: k, windowsVirtualKeyCode: k === "Escape" ? 27 : 0 }); await sleep(700); };
  await ob.js(`app.plugins.plugins["chordpro-songs"].settings.viewFontSize = 28`);
  await ob.js(`app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath("songs/${song}"), { state: { mode: "view" } })`);
  await ob.waitFor(`!!document.querySelector(".cp-mode-view .cp-chord")`, "song open");
  await sleep(500);
  const before = await st();
  console.log("before", JSON.stringify(before));

  await click(`.cp-toolbar button[aria-label="Fullscreen"]`);
  let s = await st();
  console.log("fullscreen", JSON.stringify(s));
  assert.ok(s.fs, "fullscreen on");
  assert.equal(s.toolbar, "none"); assert.equal(s.fsbar, "flex");
  assert.ok(s.x === 0 && s.y === 0 && s.w === s.win[0] && s.h === s.win[1], "covers the window");
  assert.ok(s.scrollH > before.scrollH + 100, "more height for the song");
  assert.ok(parseInt(s.colW) > parseInt(before.colW) || +s.cols > +before.cols, "columns re-laid out for the larger area");
  if (shots) await ob.screenshot(join(shots, "fullscreen.png"));
  console.log(`✓ fullscreen covers the window (real fullscreen: ${s.real})`);

  assert.equal(await ob.js(`${V}.fitted`), false, "a song longer than the screen isn't centred");

  if (s.paged) { // tap still turns a column
    await ob.cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: s.win[0] * 0.7, y: s.win[1] / 2, button: "left", clickCount: 1 });
    await ob.cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: s.win[0] * 0.7, y: s.win[1] / 2, button: "left", clickCount: 1 });
    await sleep(700);
    const t = await st(); assert.equal(t.left, t.step, "tap turns a column in fullscreen"); console.log("✓ tap turns a column, page label", t.page);
  }

  await key("Escape");
  s = await st();
  assert.ok(!s.fs && !s.real, "Esc leaves fullscreen"); assert.notEqual(s.toolbar, "none");
  assert.equal(s.scrollH, before.scrollH, "back to the normal size");
  console.log("✓ Esc leaves fullscreen");

  // leaving real fullscreen another way (F11, system back) also leaves the view's fullscreen
  await click(`.cp-toolbar button[aria-label="Fullscreen"]`);
  s = await st();
  if (s.real) {
    await ob.js(`document.exitFullscreen()`);
    await sleep(500);
    s = await st();
    assert.ok(!s.fs && !s.real, "fullscreenchange leaves fullscreen"); assert.notEqual(s.toolbar, "none");
    console.log("✓ leaving real fullscreen elsewhere leaves fullscreen");
  } else {
    await key("Escape");
    console.log("(no real fullscreen here: fullscreenchange not tested)");
  }

  await ob.js(`app.commands.executeCommandById("chordpro-songs:toggle-fullscreen")`); await sleep(700);
  assert.ok((await st()).fs, "command enters");
  await click(`.cp-fsbar button[aria-label^="Exit fullscreen"]`);
  assert.ok(!(await st()).fs, "exit button leaves");
  console.log("✓ command and exit button");

  // a short song is centred at the text size that is set: it only moves, the layout stays as it is
  const INK = ".cp-title, .cp-subtitle, .cp-meta, .cp-comment, .cp-directive, .cp-raw, .cp-section-label, .cp-word";
  const fit = () => ob.js(`(() => {
    const v = ${V}, sc = v.scrollEl.getBoundingClientRect(), range = document.createRange();
    const ink = (root) => { let l = 1e9, t = 1e9, r = -1e9, b = -1e9;
      for (const e of root.querySelectorAll(${JSON.stringify(INK)})) { range.selectNodeContents(e); const q = range.getBoundingClientRect(); if (!q.width) continue;
        l = Math.min(l, q.left); t = Math.min(t, q.top); r = Math.max(r, q.right); b = Math.max(b, q.bottom); }
      return { l: l - sc.left, t: t - sc.top, r: sc.right - r, b: sc.bottom - b }; };
    const cols = [...v.songEl.querySelectorAll(".cp-col")].map(ink);
    // every word's place in its column (or the song) and its size, as drawn
    const layout = () => [...v.songEl.querySelectorAll(".cp-word")].map((e) => { const box = e.closest(".cp-col") ?? v.songEl, w = e.getBoundingClientRect(), c = box.getBoundingClientRect();
      return [box === v.songEl ? -1 : [...box.parentElement.children].indexOf(box), w.left - c.left, w.top - c.top, w.width, w.height]; });
    const fitted = layout(); v.unfit(); const plain = layout(); v.centerOnScreen();
    const same = fitted.length === plain.length && fitted.every((f, i) => f.every((n, j) => Math.abs(n - plain[i][j]) < 1));
    return { fitted: v.fitted, transform: v.songEl.style.transform, font: getComputedStyle(v.songEl).fontSize, ink: ink(v.songEl), cols, sameLayout: same, words: fitted.length };
  })()`);
  const checkCentred = async (label, font) => {
    const f = await fit();
    console.log(label, JSON.stringify({ ...f, cols: f.cols.length }));
    assert.ok(f.fitted && /^translate\([^)]*\)$/.test(f.transform), label + ": moved, not scaled");
    assert.equal(f.font, font + "px", label + ": the text size that is set");
    assert.ok(f.sameLayout && f.words > 20, label + ": no word moved in the layout or changed its size");
    const { l, t, r, b } = f.ink;
    assert.ok(Math.min(l, r) >= 23 && Math.min(t, b) >= 15, label + ": all on screen, with a margin");
    assert.ok(Math.abs(l - r) < 2 && Math.abs(t - b) < 2, label + ": centred");
    // columns keep their order and don't overlap after sliding together
    for (let i = 1; i < f.cols.length; i++) assert.ok(f.cols[i].l > (await ob.js(`${V}.scrollEl.clientWidth`)) - f.cols[i - 1].r + 10, label + ": columns apart");
    return f;
  };
  await ob.js(`app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath("songs/short.cho"), { state: { mode: "view" } })`);
  await ob.waitFor(`${V}.file?.name === "short.cho" && !!document.querySelector(".cp-mode-view .cp-chord")`, "short song open");
  await ob.js(`${V}.setFullscreen(true)`); await sleep(800);
  let f = await checkCentred("columns", 28);
  assert.ok(f.cols.length >= 2, "short song in columns");
  if (shots) await ob.screenshot(join(shots, "fit-columns.png"));
  await ob.js(`(() => { const p = app.plugins.plugins["chordpro-songs"]; p.settings.columns = false; p.refreshViews(); })()`); await sleep(500);
  await ob.js(`app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath("songs/tiny.cho"), { state: { mode: "view" } })`);
  await ob.waitFor(`${V}.file?.name === "tiny.cho" && !!document.querySelector(".cp-mode-view .cp-chord")`, "tiny song open");
  await sleep(800);
  f = await checkCentred("one column", 28);
  assert.equal(f.cols.length, 0);
  if (shots) await ob.screenshot(join(shots, "fit-one-column.png"));

  // the zoom buttons change the text by what they say, and the song stays centred while it fits
  const zoomLabel = () => ob.js(`document.querySelector(".cp-fsbar .cp-zoom-reset").textContent`);
  await click(`.cp-fsbar .cp-zoom-reset`);
  assert.equal(await zoomLabel(), "100%");
  const at100 = await checkCentred("reset", 20);
  if (shots) await ob.screenshot(join(shots, "fit-100.png"));
  await click(`.cp-fsbar button[aria-label="Larger text"]`);
  assert.equal(await zoomLabel(), "110%");
  const at110 = await checkCentred("zoomed in", 22);
  assert.ok(at110.ink.l < at100.ink.l && at110.ink.t < at100.ink.t, "larger text takes more room");
  // too large for the screen: the normal layout, which scrolls
  for (let i = 0; i < 9; i++) await click(`.cp-fsbar button[aria-label="Larger text"]`);
  assert.equal(await zoomLabel(), "200%");
  const big = await ob.js(`({ fitted: ${V}.fitted, transform: ${V}.songEl.style.transform, over: ${V}.scrollEl.scrollHeight > ${V}.scrollEl.clientHeight, overflow: getComputedStyle(${V}.scrollEl).overflowY })`);
  assert.deepEqual(big, { fitted: false, transform: "", over: true, overflow: "auto" }, "a song larger than the screen scrolls");
  await ob.js(`(() => { const p = app.plugins.plugins["chordpro-songs"]; p.settings.viewFontSize = 28; p.refreshViews(); })()`); await sleep(300);
  await checkCentred("back", 28);
  console.log("✓ zoom buttons in fullscreen: text size as shown, song centred while it fits");

  await ob.js(`${V}.setMode("edit")`); await sleep(500);
  assert.equal(await ob.js(`${V}.fitted || !!${V}.songEl.style.transform`), false, "chord editing isn't centred");
  await ob.js(`${V}.setMode("view")`); await sleep(300);
  await ob.js(`${V}.setFullscreen(false)`); await sleep(800);
  assert.equal(await ob.js(`${V}.fitted || !!${V}.songEl.style.transform`), false, "not centred outside fullscreen");
  // saved, as the zoom buttons saved the settings of this part and the phone part loads them
  await ob.js(`(() => { const p = app.plugins.plugins["chordpro-songs"]; Object.assign(p.settings, { columns: true, viewFontSize: 20 }); p.refreshViews(); return p.saveSettings(); })()`);
  console.log("✓ short song centred in fullscreen, text size and layout unchanged");

  // phone: no real fullscreen needed, the overlay covers the app (incl. the mobile toolbar)
  await ob.js(`app.emulateMobile(true)`).catch(() => {});
  await sleep(1500);
  await ob.waitFor(`document.body.classList.contains("is-mobile") && app.workspace.layoutReady && !!app.plugins.plugins["chordpro-songs"]`, "mobile");
  await ob.cdp("Emulation.setDeviceMetricsOverride", { width: 820, height: 1180, deviceScaleFactor: 1, mobile: true });
  await ob.js(`app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath("songs/${song}"), { state: { mode: "view" } })`);
  await ob.waitFor(`!!document.querySelector(".cp-mode-view .cp-chord")`, "song on mobile");
  await sleep(500);
  await ob.js(`${V}.setFullscreen(true)`); await sleep(800);
  s = await st();
  console.log("mobile fullscreen", JSON.stringify(s));
  assert.ok(s.x === 0 && s.y === 0 && s.w === s.win[0] && s.h === s.win[1], "covers the window on mobile");
  const top = await ob.js(`(() => { const r = ${V}.scrollEl.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.bottom - 20); return ${V}.contentEl.contains(e); })()`);
  assert.ok(top, "nothing of Obsidian on top of the song");
  if (shots) await ob.screenshot(join(shots, "fullscreen-mobile.png"));
  console.log("✓ mobile fullscreen");
  assert.deepEqual(ob.errors.filter((e) => /chordpro|cp-/i.test(e.text ?? "")), []);
  console.log("all fullscreen tests passed");
} catch (e) {
  failed = true;
  console.error("FAILED:", e.message);
  if (shots) await ob.screenshot(join(shots, "fullscreen-fail.png")).catch(() => {});
} finally {
  await ob.close();
  rmSync(vault, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
