// End-to-end test of chord and lyrics editing with the pointer, in a real (isolated) Obsidian: the cursor where
// a chord is added, double tap / double click to change lyrics, dragging chords and cancelling that; with a mouse
// on desktop, with touch on an emulated phone and tablet.
// Run: OBSIDIAN_HARNESS_TMP=<dir> node test/e2e-editing.mjs [--shots <dir>]  (after npm run build)
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

const SONG = "songs/Morning Field.cho";
const LINES = ["[G]Over the [D/F#]morning field", "slowly the [Em]light comes [C]in", "nobody has [G]told the birds", "that the [D]winter is [G]over"];
const verse = (i) => ["{start_of_verse}", ...LINES.map((l) => (i ? l.replace(/\[[^\]]*\]/g, "") : l)), "{end_of_verse}", ""];
const ORIGINAL = ["{title: Morning Field}", ...Array.from({ length: 9 }, (_, i) => verse(i)).flat()].join("\n");
const V = `app.workspace.getLeavesOfType("chordpro-song")[0].view`;

/** Open the song in edit mode in an Obsidian of its own, and run `fn` with helpers for it. */
async function session(name, options, settings, fn) {
  const vault = mkdtempSync(join(tmpdir(), "cp-vault-"));
  mkdirSync(join(vault, "songs"), { recursive: true });
  writeFileSync(join(vault, SONG), ORIGINAL);
  const ob = await launchObsidian({ vaultDir: vault, pluginId: "chordpro-songs", pluginDir: join(here, "..", "dist"), ...options });
  const { js, cdp, waitFor } = ob;
  const t = {
    js, cdp, waitFor,
    disk: () => readFileSync(join(vault, SONG), "utf8"),
    /** line `li` of the song as ChordPro */
    line: (li) => js(`${V}.getViewData().split("\\n")[${li}]`),
    text: () => js(`${V}.getViewData()`),
    shot: async (file) => { if (shots) await ob.screenshot(join(shots, `${name}-${file}.png`)); },
    rect: (sel) => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) throw new Error("missing " + ${JSON.stringify(sel)}); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, l: r.left, t: r.top, r: r.right, b: r.bottom }; })()`),
    letter: (li, pos) => t.rect(`.cp-line[data-li="${li}"] .cp-ch[data-pos="${pos}"]`),
    chord: (li, ci) => t.rect(`.cp-chord[data-li="${li}"][data-ci="${ci}"]`),
    visible: (sel) => js(`!!document.querySelector(${JSON.stringify(sel)})?.offsetParent`),
    /** the letter with a cursor before it, as [line, position] */
    cursor: (cls) => js(`(() => { const c = [...document.querySelectorAll(".cp-song .cp-ch.${cls}")]; if (c.length > 1) throw new Error("${cls}: " + c.length); return c.length ? [Number(c[0].closest(".cp-line").dataset.li), Number(c[0].dataset.pos)] : null; })()`),
    popField: () => js(`document.activeElement?.closest(".cp-pop") ? document.activeElement.tagName : null`),
    type: (text) => cdp("Input.insertText", { text }),
    key: async (key, modifiers = 0) => {
      const vk = { Enter: 13, Escape: 27, Delete: 46 }[key] ?? key.toUpperCase().charCodeAt(0);
      const e = { key, code: key.length === 1 ? "Key" + key.toUpperCase() : key, windowsVirtualKeyCode: vk, modifiers };
      await cdp("Input.dispatchKeyEvent", { type: "keyDown", ...e, text: key === "Enter" ? "\r" : undefined });
      await cdp("Input.dispatchKeyEvent", { type: "keyUp", ...e });
    },
    mouse: (type, x, y, buttons = type === "mouseReleased" ? 0 : 1) => cdp("Input.dispatchMouseEvent", { type, x, y, button: buttons || type === "mouseReleased" ? "left" : "none", buttons, clickCount: type === "mouseMoved" ? 0 : 1 }),
    click: async (p) => { await t.mouse("mousePressed", p.x, p.y); await t.mouse("mouseReleased", p.x, p.y); },
    touch: (type, x, y) => cdp("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" || type === "touchCancel" ? [] : [{ x, y }] }),
    tap: async (p) => { await t.touch("touchStart", p.x, p.y); await t.touch("touchEnd"); },
    slide: async (a, b, touch, steps = 8) => {
      for (let i = 1; i <= steps; i++) {
        const x = a.x + ((b.x - a.x) * i) / steps, y = a.y + ((b.y - a.y) * i) / steps;
        await (touch ? t.touch("touchMove", x, y) : t.mouse("mouseMoved", x, y));
      }
      await sleep(50); // moves are delivered once per frame
    },
  };
  let error = null;
  try {
    await js(`Object.assign(app.plugins.plugins["chordpro-songs"].settings, ${JSON.stringify(settings)})`);
    await js(`app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(${JSON.stringify(SONG)}), { state: { mode: "edit" } })`);
    await waitFor(() => js(`!!document.querySelector(".cp-mode-edit .cp-ch")`), "edit mode");
    if (options.mobile) await js(`(app.workspace.leftSplit.collapse(), app.workspace.rightSplit.collapse())`);
    await sleep(500);
    await fn(t);
    assert.deepEqual(ob.errors.filter((e) => /chordpro|cp-|plugin:chordpro/i.test(e.text)), [], "plugin errors in console");
  } catch (e) {
    error = e;
    console.error("console errors:", ob.errors.slice(-5));
    await t.shot("zz-failure").catch(() => {});
  } finally {
    await ob.close();
    rmSync(vault, { recursive: true, force: true });
  }
  if (error) throw error;
}

async function desktop(t) {
  // ---- the cursor follows the mouse, and stays where the chord is being added
  let p = await t.letter(3, 7);
  await t.mouse("mouseMoved", p.x, p.y, 0);
  assert.deepEqual(await t.cursor("is-hover"), [3, 7]);
  await t.shot("1-hover");
  await t.click(p);
  assert.deepEqual(await t.cursor("is-caret"), [3, 7]);
  assert.equal(await t.popField(), "INPUT");
  await t.js(`document.querySelector(".cp-pop input").value = ""`);
  await t.type("Am");
  await t.shot("2-add");
  // another letter: only the cursor moves, what was typed stays
  await sleep(500);
  p = await t.letter(3, 0);
  await t.click(p);
  assert.deepEqual(await t.cursor("is-caret"), [3, 0]);
  await t.js(`document.querySelector('.cp-pop-cursor button[aria-label$="right"]').click()`);
  assert.deepEqual(await t.cursor("is-caret"), [3, 1]);
  await t.js(`document.querySelector('.cp-pop-cursor button[aria-label$="left"]').click()`);
  await t.js(`document.querySelector('.cp-pop-cursor button[aria-label$="left"]').click()`); // the start of the line: stays
  assert.deepEqual(await t.cursor("is-caret"), [3, 0]);
  await t.key("Enter");
  assert.equal(await t.line(3), "[Am]" + LINES[1]);
  assert.equal(await t.cursor("is-caret"), null);
  await t.key("z", 2);
  assert.equal(await t.text(), ORIGINAL);
  console.log("✓ mouse: cursor under the pointer and where the chord is added");

  // ---- Esc while dragging lets go; the pointer moving on and its release do nothing any more
  const chord = await t.chord(2, 1), far = await t.letter(4, 11);
  await t.mouse("mousePressed", chord.x, chord.y);
  await t.slide(chord, far, false);
  assert.ok(await t.visible(".cp-ghost") && await t.visible(".cp-dropbar") && await t.visible(".cp-chord.is-dragging"));
  assert.equal((await t.cursor("is-drop"))[0], 4);
  await t.shot("3-drag");
  await t.key("Escape");
  const clean = async () => {
    assert.equal(await t.js(`document.querySelectorAll(".cp-ghost, .is-dragging, .is-home, .is-drop").length`), 0);
    assert.equal(await t.visible(".cp-dropbar"), false);
    assert.equal(await t.text(), ORIGINAL);
  };
  await clean();
  await t.slide(far, { x: far.x + 30, y: far.y }, false, 3);
  await t.mouse("mouseReleased", far.x + 30, far.y);
  await clean();
  assert.equal(await t.js(`${V}.undoStack.length`), 0, "no undo step");
  console.log("✓ mouse: Esc cancels a drag");

  // ---- back onto the shadow, or onto the bar at the bottom: nothing changes
  await t.mouse("mousePressed", chord.x, chord.y);
  await t.slide(chord, far, false);
  assert.equal(await t.js(`!!document.querySelector(".cp-chord.is-dragging.is-home")`), false);
  await t.slide(far, chord, false);
  assert.ok(await t.js(`!!document.querySelector(".cp-chord.is-dragging.is-home") && !!document.querySelector(".cp-ghost.is-home")`));
  assert.equal(await t.cursor("is-drop"), null);
  await t.shot("4-drag-home");
  await t.mouse("mouseReleased", chord.x, chord.y);
  await clean();
  await t.mouse("mousePressed", chord.x, chord.y);
  await t.slide(chord, far, false);
  const bar = await t.rect(".cp-dropbar");
  await t.slide(far, bar, false);
  assert.ok(await t.visible(".cp-dropbar.is-over"));
  await t.mouse("mouseReleased", bar.x, bar.y);
  await clean();
  // … and moving by one letter still works: the chord moves as far as the pointer, wherever it was grabbed
  const w = await t.letter(2, 9), grab = { x: chord.r - 3, y: chord.y };
  await t.mouse("mousePressed", grab.x, grab.y);
  await t.slide(grab, { x: grab.x + (w.r - w.l), y: grab.y }, false);
  assert.deepEqual(await t.cursor("is-drop"), [2, 10]);
  await t.mouse("mouseReleased", grab.x + (w.r - w.l), grab.y);
  assert.equal(await t.line(2), "[G]Over the m[D/F#]orning field");
  await t.key("z", 2);
  assert.equal(await t.text(), ORIGINAL);
  console.log("✓ mouse: dropping on the shadow or the cancel bar changes nothing");

  // ---- double click: the chord's name, the line's lyrics
  await t.click(chord);
  await t.click(chord);
  assert.equal(await t.js(`document.querySelector(".cp-pop input").value`), "D/F#");
  await t.key("Escape");
  await sleep(500);
  p = await t.letter(3, 11);
  await t.click(p);
  await t.click(p);
  assert.equal(await t.popField(), "TEXTAREA");
  assert.equal(await t.js(`document.activeElement.value + "|" + document.activeElement.selectionStart`), "slowly the light comes in|11");
  await t.type("first ");
  assert.equal(await t.js(`document.querySelector('.cp-line[data-li="3"] .cp-textrow:has([data-pos="17"])').textContent.trim()`), "light", "shown while typing");
  assert.equal(await t.js(`document.querySelector('.cp-line[data-li="3"] .cp-box:has([data-pos="17"]) .cp-chord').textContent`), "Em", "with its chord");
  assert.equal(await t.text(), ORIGINAL, "not written yet");
  await t.shot("5-text");
  await t.key("Escape");
  await clean();
  assert.equal(await t.js(`document.querySelector('.cp-line[data-li="3"]').textContent.includes("first")`), false);
  await sleep(500);
  await t.click(p);
  await t.click(p);
  await t.type("first ");
  await t.key("Enter");
  assert.equal(await t.line(3), "slowly the first [Em]light comes [C]in");
  assert.equal(await t.visible(".cp-pop"), false);
  await t.key("z", 2);
  assert.equal(await t.text(), ORIGINAL, "one undo step");
  // clicking elsewhere keeps the text; so do the toolbar's buttons and leaving the file
  const edit = async (text) => { await sleep(500); await t.click(p); await t.click(p); await t.type(text); };
  await edit("a ");
  await t.click(await t.letter(2, 3)); // (the line above: the popover is below)
  assert.equal(await t.line(3), "slowly the a [Em]light comes [C]in");
  assert.equal(await t.visible(".cp-pop"), false, "that click only finishes the text");
  await edit("b ");
  await t.click(await t.rect(`.cp-toolbar button[title^="Transpose the song a semitone up"]`));
  assert.equal(await t.line(3), "slowly the b a [Fm]light comes [Db]in");
  await t.js(`${V}.undo()`);
  await edit("c ");
  await t.js(`${V}.setMode("source")`);
  assert.match(await t.js(`document.querySelector(".cp-source .cm-content").textContent`), /slowly the c b a \[Em\]light/);
  await t.js(`${V}.setMode("edit")`);
  await edit("d ");
  await t.js(`app.workspace.getLeaf(false).setViewState({ type: "empty" })`);
  await t.waitFor(() => /slowly the d c b a \[Em\]light comes \[C\]in/.test(t.disk()), "lyrics saved when the view closes");
  console.log("✓ mouse: double click edits lyrics, chords stay with their words");
}

async function phone(t) {
  await t.shot("0-edit");
  // ---- tap: the cursor shows at once; the popover follows when it can't become a double tap
  let p = await t.letter(3, 7);
  await t.tap(p);
  assert.deepEqual(await t.cursor("is-caret"), [3, 7]);
  assert.equal(await t.visible(".cp-pop"), false);
  await t.waitFor(() => t.visible(".cp-pop"), "popover after a tap");
  await sleep(300);
  assert.equal(await t.popField(), "INPUT", "the field has the focus");
  await t.shot("1-add");
  // cursor buttons: the popover and the focus stay where they are
  const right = `.cp-pop-cursor button[aria-label$="right"]`;
  const button = await t.rect(right);
  await t.tap(button);
  await t.tap(button);
  await t.waitFor(async () => (await t.cursor("is-caret"))?.join() === "3,9", "cursor moved by two letters");
  assert.deepEqual(await t.rect(right), button);
  assert.equal(await t.popField(), "INPUT");
  await t.js(`document.querySelector(".cp-pop input").value = ""`);
  await t.type("Am");
  // moving the cursor by tapping keeps what was typed; a tap beside the lines closes the popover
  await t.tap(await t.letter(3, 0));
  assert.deepEqual(await t.cursor("is-caret"), [3, 0]);
  assert.equal(await t.js(`document.querySelector(".cp-pop input").value`), "Am");
  await sleep(400);
  assert.equal(await t.popField(), "INPUT");
  await t.tap(await t.rect(".cp-title"));
  assert.equal(await t.visible(".cp-pop"), false);
  assert.equal(await t.text(), ORIGINAL);
  console.log("✓ touch: cursor where the chord is added");

  // ---- double tap: lyrics
  await sleep(400);
  p = await t.letter(3, 11);
  await t.tap(p);
  await sleep(120);
  await t.tap({ x: p.x + 6, y: p.y + 4 });
  assert.equal(await t.popField(), "TEXTAREA");
  await sleep(500);
  assert.equal(await t.popField(), "TEXTAREA", "keeps the focus");
  assert.equal(await t.js(`document.querySelector(".cp-pop-text").offsetParent !== null && document.querySelector(".cp-pop-form").offsetParent === null`), true);
  await t.type("first ");
  await t.shot("2-text");
  await t.tap(await t.rect(".cp-pop-buttons .mod-cta"));
  await t.waitFor(async () => (await t.line(3)) === "slowly the first [Em]light comes [C]in", "lyrics changed");
  await t.js(`${V}.undo()`);
  await sleep(400);
  await t.tap(p);
  await sleep(120);
  await t.tap(p);
  await t.type("x");
  await t.tap(await t.rect(".cp-pop-buttons button:not(.mod-cta)"));
  await t.waitFor(async () => !(await t.visible(".cp-pop")), "cancelled");
  assert.equal(await t.text(), ORIGINAL);
  // a tap on a chord selects it, a double tap renames it
  const chord = await t.chord(2, 1);
  await sleep(400);
  await t.tap(chord);
  await sleep(120);
  assert.ok((await t.rect(".cp-selbar button")).b <= (await t.rect(".mobile-navbar")).t, "the selection toolbar shows, above Obsidian's navigation bar");
  await t.tap(await t.chord(2, 1));
  assert.equal(await t.js(`document.querySelector(".cp-pop input").value`), "D/F#");
  await t.tap(await t.rect(`.cp-pop-form button[aria-label="Cancel"]`));
  await t.waitFor(async () => !(await t.visible(".cp-pop")), "popover closed by its button");
  console.log("✓ touch: double tap edits lyrics or the chord");

  // ---- drag: a loupe above the finger; the shadow and the bar cancel
  const far = await t.letter(4, 11);
  await t.touch("touchStart", chord.x, chord.y);
  await t.slide(chord, far, true);
  const drop = await t.cursor("is-drop");
  assert.equal(drop[0], 4);
  const loupe = await t.rect(".cp-loupe");
  assert.ok(loupe.b < far.y - 25, "the loupe is above the finger");
  // in it: the line as it will be, with its other chords and the dragged one, its beginning in view
  const inLoupe = () => t.js(`(() => {
    const clip = document.querySelector(".cp-loupe-lines").getBoundingClientRect();
    const seen = (e) => { const r = e.getBoundingClientRect(); return r.left >= clip.left - 1 && r.right <= clip.right + 1 && r.top >= clip.top - 1 && r.bottom <= clip.bottom + 1; };
    return [...document.querySelectorAll(".cp-loupe .cp-line")].map((l) => ({
      li: Number(l.dataset.li), text: [...l.querySelectorAll(".cp-textrow")].map((e) => e.textContent).join("").trim(),
      chords: [...l.querySelectorAll(".cp-chord")].filter(seen).map((c) => c.textContent + (c.matches(".is-moving") ? "*" : "") + (c.matches(".is-dragging") ? (c.matches(".is-home") ? "!" : "?") : "")).join(" "),
      drop: Number(l.querySelector(".is-drop")?.dataset.pos ?? -1) }));
  })()`);
  assert.deepEqual(await inLoupe(), [{ li: 4, text: "nobody has told the birds", chords: "D/F#* G", drop: drop[1] }]);
  await t.shot("3-drag");
  // in the next line, the shadow's line shows as well
  const near = await t.letter(3, 3);
  await t.slide(far, near, true);
  assert.deepEqual((await inLoupe()).map((l) => [l.li, l.chords]), [[2, "G D/F#?"], [3, "D/F#* Em C"]]);
  await t.shot("3b-drag-next-line");
  // within the line: before and after the shadow
  const inLine = await t.letter(2, 4);
  await t.slide(near, inLine, true);
  assert.deepEqual((await inLoupe()).map((l) => [l.li, l.chords]), [[2, "G D/F#* D/F#?"]]);
  await t.shot("3c-drag-same-line");
  const after = await t.letter(2, 18);
  await t.slide(inLine, after, true);
  assert.deepEqual((await inLoupe()).map((l) => [l.li, l.chords]), [[2, "G D/F#? D/F#*"]]);
  await t.slide(after, far, true);
  await t.slide(far, chord, true);
  assert.ok(await t.js(`!!document.querySelector(".cp-chord.is-dragging.is-home") && document.querySelector(".cp-loupe").textContent.includes("Stays here")`));
  assert.deepEqual((await inLoupe()).map((l) => [l.li, l.chords, l.drop]), [[2, "G D/F#!", -1]]);
  assert.equal(await t.cursor("is-drop"), null);
  await t.shot("4-drag-home");
  await t.touch("touchEnd");
  assert.equal(await t.text(), ORIGINAL);
  await t.touch("touchStart", chord.x, chord.y);
  await t.slide(chord, far, true);
  const bar = await t.rect(".cp-dropbar span:last-child"), nav = await t.rect(".mobile-navbar");
  assert.ok(bar.b <= nav.t, "Obsidian's navigation bar doesn't cover the cancel bar");
  await t.slide(far, bar, true);
  assert.ok(await t.visible(".cp-dropbar.is-over"));
  await t.shot("5-drag-bar");
  await t.touch("touchEnd");
  assert.equal(await t.text(), ORIGINAL);
  assert.equal(await t.visible(".cp-dropbar"), false);
  const [start, end] = [await t.chord(2, 1), await t.letter(4, 11)]; // (near the bar the song scrolled a little)
  await t.touch("touchStart", start.x, start.y);
  await t.slide(start, end, true);
  await t.touch("touchEnd");
  assert.match(await t.line(4), /\[D\/F#\]/, "dropped into the other line");
  await t.js(`${V}.undo()`);
  assert.equal(await t.text(), ORIGINAL);
  console.log("✓ touch: loupe while dragging; the shadow and the bar cancel");

  // ---- the display settings: German names in the loupe and while typing lyrics; chord numbers are for the reading view only
  const set = (s) => t.js(`(() => { const p = app.plugins.plugins["chordpro-songs"]; Object.assign(p.settings, ${JSON.stringify(s)}); p.refreshViews(); })()`);
  await set({ german: true, numbers: true });
  const [from, to] = [await t.chord(2, 1), await t.letter(3, 3)];
  await t.touch("touchStart", from.x, from.y);
  await t.slide(from, to, true);
  assert.deepEqual((await inLoupe()).map((l) => [l.li, l.chords]), [[2, "G D/Fis?"], [3, "D/Fis* Em C"]]);
  await t.slide(to, from, true);
  await t.touch("touchEnd");
  await t.js(`(() => { const v = ${V}; v.openPop({ mode: "text", li: 2 }); v.popText.value = "Now over the morning field"; v.popText.dispatchEvent(new Event("input")); })()`);
  assert.equal(await t.js(`[...document.querySelectorAll('.cp-song .cp-line[data-li="2"] .cp-chord')].map((e) => e.textContent).join(" ")`), "G D/Fis");
  await t.js(`${V}.finishText()`);
  assert.equal(await t.line(2), "Now [G]over the [D/F#]morning field", "the file keeps the English names");
  await t.js(`${V}.undo()`);
  await set({ german: false, numbers: false });
  assert.equal(await t.text(), ORIGINAL);
  console.log("✓ touch: German names and chord numbers");

  // ---- scrolling the song isn't a tap
  p = await t.letter(11, 4);
  await t.touch("touchStart", p.x, p.y);
  await t.slide(p, { x: p.x, y: p.y - 200 }, true, 12);
  await t.touch("touchEnd");
  await sleep(500);
  assert.ok(await t.js(`${V}.scrollEl.scrollTop > 100`), "scrolled");
  assert.equal(await t.visible(".cp-pop"), false);
  assert.equal(await t.cursor("is-caret"), null);
  console.log("✓ touch: scrolling");
}

async function tablet(t) {
  const state = () => t.js(`(() => { const v = ${V}; return { paged: v.paged, n: v.nCols, cols: document.querySelectorAll(".cp-col").length, w: v.contentEl.offsetWidth }; })()`);
  const before = await state();
  assert.ok(before.paged && before.n >= 2, "a long song in paged columns");
  // the keyboard opens and takes half the height: the song keeps its columns, the letter and the popover are visible
  const li = await t.js(`Number([...[...document.querySelectorAll(".cp-col")][1].querySelectorAll(".cp-line")].at(-1).dataset.li)`);
  await t.tap(await t.letter(li, 4));
  await t.waitFor(() => t.visible(".cp-pop"), "popover");
  await t.cdp("Emulation.setDeviceMetricsOverride", { width: 1180, height: 470, deviceScaleFactor: 1, mobile: true });
  await sleep(400);
  assert.deepEqual(await state(), before);
  assert.deepEqual(await t.cursor("is-caret"), [li, 4]);
  const inView = async (r) => { const s = await t.rect(".cp-scroll"); return r.t >= s.t - 1 && r.b <= s.b + 1; };
  assert.ok(await inView(await t.letter(li, 4)), "the letter is visible above the keyboard");
  assert.ok(await inView(await t.rect(".cp-pop-form")), "so is the field");
  await t.shot("1-keyboard");
  await t.js(`document.querySelector(".cp-pop input").value = ""`);
  await t.type("Am");
  await t.key("Enter");
  await t.cdp("Emulation.setDeviceMetricsOverride", { width: 1180, height: 820, deviceScaleFactor: 1, mobile: true });
  await sleep(400);
  assert.match(await t.line(li), /^.{4}\[Am\]/);
  assert.deepEqual(await state(), before);
  assert.equal(await t.js(`${V}.scrollEl.scrollTop`), 0);
  await t.js(`${V}.undo()`);
  // swiping pages is neither a tap nor a drag
  const p = await t.letter(li, 4);
  await t.touch("touchStart", p.x, p.y);
  await t.slide(p, { x: p.x - 300, y: p.y }, true);
  await t.touch("touchEnd");
  await sleep(700);
  assert.ok(await t.js(`${V}.scrollEl.scrollLeft > 100`), "page turned");
  assert.equal(await t.visible(".cp-pop"), false);
  assert.equal(await t.text(), ORIGINAL);
  console.log("✓ tablet: the song keeps its columns while the keyboard is open");
}

let failed = false;
try {
  await session("desktop", {}, { columns: false }, desktop);
  await session("phone", { mobile: "phone" }, {}, phone);
  await session("tablet", { mobile: "tablet", width: 1180, height: 820 }, { editFontSize: 26 }, tablet);
  console.log("all editing tests passed");
} catch (e) {
  failed = true;
  console.error("FAILED:", e.stack);
}
process.exit(failed ? 1 : 0);
