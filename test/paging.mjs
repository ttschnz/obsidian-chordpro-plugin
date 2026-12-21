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
  // the columns are real elements laid out by the view (no CSS multi-column)
  const layout = () => ob.js(`(() => {
    const v = ${V}, s = v.songEl, sc = v.scrollEl.getBoundingClientRect();
    const cols = [...s.querySelectorAll(".cp-cols > .cp-col")];
    const lines = [...s.querySelectorAll(".cp-line")];
    const lis = lines.map((l) => +l.dataset.li);
    const t = s.querySelector(".cp-title").getBoundingClientRect(), row = s.querySelector(".cp-cols").getBoundingClientRect();
    return {
      cols: cols.length, total: v.totalColumns, multicol: getComputedStyle(s).columnCount, lines: lines.length,
      ordered: lis.every((li, i) => !i || li > lis[i - 1]),
      clipped: lines.filter((l) => { const r = l.getBoundingClientRect(); return r.top < sc.top - 0.5 || r.bottom > sc.bottom + 0.5; }).length,
      shortSplit: s.querySelectorAll(".cp-cont:not(.cp-split)").length,
      labelLast: cols.filter((c) => { const last = c.lastElementChild; return last?.matches(".cp-section-label") || last?.lastElementChild?.matches(".cp-section-label"); }).length,
      titleAbove: t.bottom <= row.top + 0.5 && t.left <= row.left + 0.5,
    };
  })()`);
  const checkLayout = async (label) => {
    const l = await layout();
    assert.ok(l.cols >= 2 && l.cols === l.total, `${label}: one column element per column ${JSON.stringify(l)}`);
    assert.equal(l.multicol, "auto", "no CSS columns");
    assert.equal(l.lines, 40, "all lines there");
    assert.ok(l.ordered, "lines in order");
    assert.equal(l.clipped, 0, "no line cut off at the bottom");
    assert.equal(l.shortSplit, 0, "short sections stay together");
    assert.equal(l.labelLast, 0, "a section label never ends a column");
    assert.ok(l.titleAbove, "title above the columns");
    return l;
  };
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
  await ob.js(`(() => { const s = app.plugins.plugins["chordpro-songs"].settings; s.viewFontSize = 28; s.editFontSize = 28; })()`);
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
  console.log("✓ column elements", JSON.stringify(await checkLayout("paged")));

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
  await checkLayout("re-layout");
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
    await checkLayout("edit");
    await ob.js(`${V}.closePop()`);
    const mouse = (type, x, y, buttons = 1) => ob.cdp("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: type === "mouseMoved" ? 0 : 1 });
    const chords = (li) => ob.js(`${V}.doc.lines[${li}].chords.map((c) => c.pos + c.name).join(" ")`);
    // drag a chord from the first column onto a letter in the second
    const d = await ob.js(`(() => {
      const [c0, c1] = document.querySelectorAll(".cp-col");
      const ch = c0.querySelector(".cp-chord"), letter = c1.querySelector(".cp-line .cp-ch[data-pos='3']");
      const a = ch.getBoundingClientRect(), b = letter.getBoundingClientRect();
      return { li: +ch.dataset.li, ci: +ch.dataset.ci, name: ch.textContent, to: +letter.closest(".cp-line").dataset.li,
        x0: a.left + a.width / 2, y0: a.top + a.height / 2, x1: b.left + b.width / 2, y1: b.top + b.height / 2 };
    })()`);
    await mouse("mousePressed", d.x0, d.y0);
    for (let i = 1; i <= 8; i++) await mouse("mouseMoved", d.x0 + ((d.x1 - d.x0) * i) / 8, d.y0 + ((d.y1 - d.y0) * i) / 8);
    await mouse("mouseReleased", d.x1, d.y1, 0);
    await settle();
    assert.ok((await chords(d.to)).split(" ").includes("3" + d.name), "chord dropped on the letter in the next column");
    s = await st(); assert.equal(s.left, 0, "dropping doesn't turn");
    console.log("✓ edit mode: drag a chord into the next column");
    // a chord in the part of a long section that continues in another column
    const c = await ob.js(`(() => { const ch = document.querySelector(".cp-cont .cp-chord"); if (!ch) return null;
      const col = [...document.querySelectorAll(".cp-col")].indexOf(ch.closest(".cp-col"));
      ${V}.goToColumn(col, true); const r = ch.getBoundingClientRect();
      return { li: +ch.dataset.li, ci: +ch.dataset.ci, x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    assert.ok(c, "a long section continues in another column");
    await sleep(300);
    const before = await chords(c.li);
    await mouse("mousePressed", c.x, c.y); await mouse("mouseReleased", c.x, c.y, 0);
    await sleep(300);
    assert.deepEqual(await ob.js(`${V}.sel`), { li: c.li, ci: c.ci }, "chord in a continued section selected");
    for (const type of ["keyDown", "keyUp"]) await ob.cdp("Input.dispatchKeyEvent", { type, key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
    await sleep(300);
    assert.notEqual(await chords(c.li), before, "keyboard moves it");
    assert.ok(await ob.js(`getComputedStyle(${V}.selBarEl).display !== "none"`), "selection toolbar shown");
    console.log("✓ edit mode: chord in a continued section, keyboard, selection toolbar");
    // dragging a chord to the right edge turns a column
    await ob.js(`${V}.select(null); ${V}.goToColumn(0, true)`);
    await sleep(300);
    const e = await ob.js(`(() => { const r = document.querySelector(".cp-col .cp-chord").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await mouse("mousePressed", e.x, e.y);
    for (let i = 1; i <= 6; i++) await mouse("mouseMoved", e.x + ((r.l + r.w - 10 - e.x) * i) / 6, y);
    await sleep(700);
    s = await st(); assert.ok(s.left >= s.step && s.left % s.step === 0, "drag to the edge turns a column");
    await mouse("mouseReleased", r.l + r.w - 10, y, 0);
    await settle();
    console.log("✓ edit mode: dragging to the edge turns a column");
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
