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
