// Paged columns with touch: swipe turns a page and snaps, tap turns one column, wheel turns one column.
// Run: OBSIDIAN_HARNESS_TMP=<dir> node test/paging.mjs [shotdir]
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { launchObsidian } from "./harness.mjs";
import { longSong } from "./fixtures/long-song.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const shots = process.argv[2];
const vault = mkdtempSync(join(tmpdir(), "cp-paging-"));
const song = "long.cho";
mkdirSync(join(vault, "songs"), { recursive: true });
writeFileSync(join(vault, "songs", song), longSong("Long Test Song", 10, 4));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ob = await launchObsidian({ vaultDir: vault, pluginId: "chordpro-songs", pluginDir: join(here, "..", "dist"), width: 1180, height: 820 });
let failed = false;
try {
  const V = `app.workspace.activeLeaf.view`;
  const st = () => ob.js(`(() => { const v = ${V}; return { left: v.scrollEl.scrollLeft, step: v.colStep, n: v.nCols, total: v.totalColumns, max: v.maxColumn, paged: v.paged, pager: v.pagerLabel.textContent, pop: !!v.pop, scrollW: v.scrollEl.scrollWidth, clientW: v.scrollEl.clientWidth }; })()`);
  const settle = () => sleep(600);
  const touch = async (type, x, y) => ob.cdp("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
  const tap = async (x, y) => { await touch("touchStart", x, y); await sleep(40); await touch("touchEnd"); await settle(); };
  const swipe = async (x0, x1, y, ms, steps = 8) => {
    await touch("touchStart", x0, y);
    for (let i = 1; i <= steps; i++) { await sleep(ms / steps); await touch("touchMove", x0 + ((x1 - x0) * i) / steps, y); }
    await touch("touchEnd");
    await settle();
  };
  await ob.cdp("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await ob.js(`app.workspace.leftSplit.collapse()`);
  await ob.js(`app.plugins.plugins["chordpro-songs"].settings.viewFontSize = 28`);
  await ob.js(`app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath("songs/${song}"), { state: { mode: "view" } })`);
  await ob.waitFor(`!!document.querySelector(".cp-mode-view .cp-chord")`, "song open");
  await sleep(500);
  const r = await ob.js(`(() => { const b = ${V}.scrollEl.getBoundingClientRect(); return { l: b.left, t: b.top, w: b.width, h: b.height }; })()`);
  const y = r.t + r.h / 2, right = r.l + r.w * 0.8, left = r.l + r.w * 0.15;
  let s = await st();
  console.log("start", JSON.stringify(s));
  assert.ok(s.paged && s.total > s.n, "song is paged");
  assert.equal(s.left, 0);
  const pages = Math.ceil(s.total / s.n);
  assert.equal(s.pager, `1/${pages}`);

  await tap(right, y);
  s = await st(); assert.equal(s.left, s.step, "tap right: one column forward"); console.log("✓ tap forward one column");
  if (shots) await ob.screenshot(join(shots, "paging-tap.png"));
  await tap(left, y);
  s = await st(); assert.equal(s.left, 0, "tap left: one column back"); console.log("✓ tap back one column");

  await swipe(right, left, y, 150);
  s = await st(); assert.equal(s.left, Math.min(s.n, s.max) * s.step, "fast swipe: one page"); console.log("✓ swipe turns a page");
  await swipe(left, right, y, 150);
  s = await st(); assert.equal(s.left, 0, "swipe back"); console.log("✓ swipe back");

  await swipe(right, right - 40, y, 800);
  s = await st(); assert.equal(s.left, 0, "small slow drag snaps back"); console.log("✓ small drag snaps back");
  await swipe(right, right - 40, y, 30, 3);
  s = await st(); assert.equal(s.left, Math.min(s.n, s.max) * s.step, "short flick turns a page"); console.log("✓ flick turns a page");

  for (let i = 0; i < 8; i++) await swipe(right, left, y, 120);
  s = await st();
  assert.equal(s.left, s.max * s.step, "last page ends on a column boundary");
  assert.equal(s.pager, `${pages}/${pages}`);
  console.log("✓ last page aligned", JSON.stringify(s));
  if (shots) await ob.screenshot(join(shots, "paging-last.png"));

  await ob.js(`${V}.goToColumn(1, true)`);
  await ob.cdp("Input.dispatchMouseEvent", { type: "mouseWheel", x: right, y, deltaX: 0, deltaY: 100 });
  await settle();
  s = await st(); assert.equal(s.left, 2 * s.step, "wheel: one column"); console.log("✓ wheel turns a column");

  await ob.js(`document.querySelector(".cp-toolbar input[type=checkbox]").click()`); // chord tones → re-layout
  await settle();
  s = await st(); assert.equal(s.left % s.step, 0); assert.ok(s.left > 0, "re-layout keeps the column"); console.log("✓ re-layout keeps the column");
  await ob.js(`document.querySelector(".cp-toolbar input[type=checkbox]").click()`);
  await settle();

  await ob.js(`${V}.setMode("edit")`);
  await sleep(500);
  s = await st();
  if (s.paged) {
    await ob.js(`${V}.goToColumn(0, true)`);
    const p = await ob.js(`(() => { const r = document.querySelector(".cp-mode-edit .cp-ch").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await tap(p.x, p.y);
    s = await st(); assert.equal(s.left, 0, "edit: tap doesn't turn"); assert.ok(s.pop, "edit: tap opens add popover");
    console.log("✓ edit mode: tap adds a chord, doesn't turn");
  } else console.log("(edit mode not paged at this size)");
  assert.deepEqual(ob.errors.filter((e) => /chordpro|cp-/i.test(e.text ?? "")), []);
  console.log("all paging tests passed");
} catch (e) {
  failed = true;
  console.error("FAILED:", e.message);
  if (shots) await ob.screenshot(join(shots, "paging-fail.png")).catch(() => {});
} finally {
  await ob.close();
  rmSync(vault, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
