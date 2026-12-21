// The view for .cho files. Three modes, like Obsidian's own:
//   view   – read only; transpose / chord tones / German names change only the display
//   edit   – click to add chords, drag / keys to move, rename, remove (saved to the file)
//   source – the ChordPro text in a CodeMirror editor
import { TextFileView, Platform, setIcon, Notice } from "obsidian";
import * as cp from "./chordpro.js";
import * as th from "./theory.js";
import { renderSong } from "./render.js";
import { createSourceEditor } from "./source-editor.js";

export const VIEW_TYPE = "chordpro-song";
export const EXTENSIONS = ["cho", "chordpro", "chopro", "crd"];

const MODE_ICON = { view: "book-open", edit: "music", source: "code" };

export class ChordProView extends TextFileView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.doc = cp.parse("");
    this.mode = plugin.settings.defaultMode;
    this.lastEditMode = "edit";
    this.sel = null;
    this.pop = null;
    this.undoStack = [];
    this.redoStack = [];
    this.src = null;
    this.srcEntry = null;
    this.drag = null;
  }

  getViewType() { return VIEW_TYPE; }
  getIcon() { return "music"; }
  getDisplayText() { return this.file?.basename ?? "Song"; }
  canAcceptExtension(ext) { return EXTENSIONS.includes(ext); }

  getState() { return { ...super.getState(), mode: this.mode }; }
  async setState(state, result) {
    if (state?.mode && MODE_ICON[state.mode]) this.mode = state.mode;
    await super.setState(state, result);
    this.applyMode();
  }

  // ------------------------------------------------------------ file data

  getViewData() {
    if (this.mode === "source" && this.src) return this.src.getText();
    return cp.serialize(this.doc);
  }

  setViewData(data, clear) {
    if (clear) {
      this.undoStack = [];
      this.redoStack = [];
      this.sel = null;
      this.closePop();
    } else if (data === this.getViewData()) return;
    this.data = data;
    this.doc = cp.parse(data);
    if (this.src) { this.src.setText(data); this.srcEntry = data; }
    this.refresh();
  }

  clear() {
    this.doc = cp.parse("");
    this.undoStack = [];
    this.redoStack = [];
    this.sel = null;
  }

  // -------------------------------------------------------------- layout

  async onOpen() {
    this.contentEl.addClass("cp-view");
    this.contentEl.tabIndex = -1;
    this.toolbarEl = this.contentEl.createDiv("cp-toolbar");
    this.scrollEl = this.contentEl.createDiv("cp-scroll");
    this.songEl = this.scrollEl.createDiv("cp-song");
    this.popEl = this.scrollEl.createDiv("cp-pop");
    this.popEl.hide();
    this.srcEl = this.contentEl.createDiv("cp-source");
    this.fsBarEl = this.contentEl.createDiv("cp-fsbar"); // controls while fullscreen (toolbar hidden)
    // docked at the bottom so it never covers chords; thumb-reachable on phones
    this.selBarEl = this.contentEl.createDiv("cp-selbar");
    this.selBarEl.hide();

    // header actions (rightmost added first)
    this.readAction = this.addAction("book-open", "Reading view", () => this.toggleReading());
    this.srcAction = this.addAction("code", "Source", () => this.toggleSource());

    this.registerDomEvent(this.songEl, "pointerdown", (e) => this.onPointerDown(e));
    this.registerDomEvent(this.songEl, "pointermove", (e) => this.onPointerMove(e));
    this.registerDomEvent(this.songEl, "pointerup", (e) => this.onPointerUp(e));
    this.registerDomEvent(this.songEl, "pointercancel", () => this.cancelDrag());
    this.registerDomEvent(this.songEl, "dblclick", (e) => {
      const c = e.target.closest(".cp-chord");
      if (c && this.mode === "edit") this.openPop({ mode: "edit", li: +c.dataset.li, ci: +c.dataset.ci });
    });
    this.registerDomEvent(this.contentEl, "keydown", (e) => this.onKey(e));
    this.registerDomEvent(this.scrollEl, "scroll", () => { this.positionFloating(); this.updatePager(); });
    this.setupPaging();
    // re-layout whenever the content area changes size (fullscreen, rotation, split panes)
    // (the whole view's outer size: the selection bar or a scrollbar appearing must not re-paginate)
    let last = "";
    const ro = new ResizeObserver(() => {
      const size = `${this.contentEl.offsetWidth}x${this.contentEl.offsetHeight}`;
      if (size !== last) { last = size; this.onResize(); }
    });
    ro.observe(this.contentEl);
    this.register(() => ro.disconnect());
    // fired at the element that left fullscreen and bubbles, so it works in pop-out windows too
    this.registerDomEvent(this.contentEl, "fullscreenchange", () => {
      // left real fullscreen another way (Esc, F11, system back): leave ours too
      if (this.fullscreen && this.realFullscreen && this.contentEl.doc.fullscreenElement !== this.contentEl) this.setFullscreen(false);
    });
    // close the chord popover on a click elsewhere; listens on the view's own window document
    // (main or pop-out) only while the popover is open
    this.outsidePointer = (e) => {
      if (this.pop && !this.popEl.contains(e.target) && !this.songEl.contains(e.target)) this.closePop();
    };
    this.register(() => this.unlistenOutside());
    this.buildPop();
    this.buildSelBar();
    this.applyMode();
  }

  async onClose() {
    this.stopAnim();
    if (this.fullscreen) this.setFullscreen(false);
    this.src?.destroy();
    this.src = null;
  }

  onResize() {
    window.clearTimeout(this.resizeTimer);
    this.resizeTimer = window.setTimeout(() => { this.layoutColumns(); this.updatePager(); this.positionFloating(); }, 60);
  }

  // --------------------------------------------------------------- modes

  setMode(mode) {
    if (mode === this.mode) return;
    if (this.mode === "source") this.leaveSource();
    if (mode !== "view") this.lastEditMode = mode;
    this.mode = mode;
    this.sel = mode === "edit" ? this.sel : null;
    this.closePop();
    this.applyMode();
    this.app.workspace.requestSaveLayout();
  }

  toggleReading() { this.setMode(this.mode === "view" ? this.lastEditMode : "view"); }
  toggleSource() { this.setMode(this.mode === "source" ? "edit" : "source"); }

  applyMode() {
    if (!this.songEl) return;
    const m = this.mode;
    this.contentEl.toggleClass("cp-mode-view", m === "view");
    this.contentEl.toggleClass("cp-mode-edit", m === "edit");
    this.contentEl.toggleClass("cp-mode-source", m === "source");
    setIcon(this.readAction, m === "view" ? "pencil" : "book-open");
    this.readAction.setAttr("aria-label", m === "view" ? "Edit chords" : "Reading view");
    this.srcAction.toggle(m !== "view");
    setIcon(this.srcAction, m === "source" ? "music" : "code");
    this.srcAction.setAttr("aria-label", m === "source" ? "Chord editing" : "Source");
    if (m === "source") this.enterSource();
    this.scrollEl.toggle(m !== "source");
    this.srcEl.toggle(m === "source");
    this.refresh();
    if (m === "edit") this.contentEl.focus({ preventScroll: true });
  }

  enterSource() {
    const text = cp.serialize(this.doc);
    this.srcEntry = text;
    if (!this.src) {
      this.src = createSourceEditor(this.srcEl, text, (t) => {
        this.doc = cp.parse(t);
        this.data = t;
        this.requestSave();
        this.renderToolbar();
      });
    } else this.src.setText(text);
    window.setTimeout(() => this.src?.focus(), 0);
  }

  /** Text edits in source mode become one undo step of the chord editor. */
  leaveSource() {
    if (!this.src) return;
    const t = this.src.getText();
    if (this.srcEntry != null && t !== this.srcEntry) {
      this.undoStack.push(this.srcEntry);
      this.redoStack = [];
      this.sel = null;
    }
    this.doc = cp.parse(t);
    this.srcEntry = null;
  }

  // ------------------------------------------------------------- render

  refresh() {
    if (!this.songEl) return;
    this.renderToolbar();
    if (this.mode === "source") return;
    const s = this.plugin.settings;
    const view = this.mode === "view";
    this.songEl.style.setProperty("--cp-font-size", (view ? s.viewFontSize : s.editFontSize) + "px");
    renderSong(this.songEl, this.doc, {
      interactive: !view,
      sel: this.sel,
      chordName: view ? this.viewTransposer() : null,
      tones: s.tones,
      german: s.german,
    });
    this.layoutColumns();
    this.updatePager();
    this.positionFloating();
  }

  /**
   * Multi-column layout: use the whole width instead of scrolling down.
   * Measures the widest line and the one-column height, then
   *  - fits on one screen  → as many columns as needed (≤ what fits), no scrolling
   *  - longer              → "pages" of n screen-high columns, scrolled sideways
   *  - only one column fits (phone) → normal vertical layout
   */
  layoutColumns() {
    const song = this.songEl, sc = this.scrollEl;
    const keepCol = this.paged ? this.currentColumn() : 0; // stay on the same column across re-layouts
    song.removeClass("cp-columns", "cp-paged");
    song.style.removeProperty("--cp-cols");
    song.style.removeProperty("--cp-col-width");
    song.style.removeProperty("--cp-page-width");
    song.style.removeProperty("--cp-col-height");
    sc.removeClass("cp-scroll-paged");
    this.endMark?.remove();
    this.paged = false;
    if (!this.plugin.settings.columns || this.mode === "source" || !sc.clientWidth) return;

    const GAP = 40, PAD_X = 24, PAD_Y = 16;
    const W = sc.clientWidth - 2 * PAD_X;
    const H = sc.clientHeight - 2 * PAD_Y;
    // candidate column counts; for each, the one-column height at that width
    // (lines wrap where needed; the title spans all columns so it is measured apart)
    const fontPx = parseFloat(getComputedStyle(song).fontSize) || 18;
    const minCol = 12 * fontPx;
    const maxCols = Math.max(1, Math.floor((W + GAP) / (minCol + GAP)));
    if (maxCols < 2) return;
    song.addClass("cp-measure-height");
    const title = [...song.querySelectorAll(".cp-title, .cp-subtitle, .cp-meta")].reduce((h, e) => h + e.getBoundingClientRect().height, 0);
    const avail = H - title - 8;
    let best = null;
    for (let c = 1; c <= maxCols; c++) {
      const w = Math.floor((W - (c - 1) * GAP) / c);
      song.style.setProperty("--cp-col-width", w + "px");
      const total = (song.scrollHeight - 2 * PAD_Y - title) * 1.08; // slack: sections don't split
      const screens = Math.ceil(total / (avail * c));
      if (!best || screens < best.screens) best = { c, w, total, screens };
    }
    if (best.c >= 2) {
      // long sections may continue in the next column; short ones stay together
      song.style.setProperty("--cp-col-width", best.w + "px");
      for (const sec of song.querySelectorAll(".cp-section")) sec.toggleClass("cp-split", sec.getBoundingClientRect().height > 0.4 * avail);
    }
    song.removeClass("cp-measure-height");
    song.style.removeProperty("--cp-col-width");
    if (best.c < 2) return; // one column is as good: normal vertical layout

    const apply = (n, paged) => {
      const colW = Math.floor((W - (n - 1) * GAP) / n);
      song.addClass("cp-columns");
      song.toggleClass("cp-paged", paged);
      song.style.setProperty("--cp-col-width", colW + "px");
      song.style.setProperty("--cp-cols", n);
      this.paged = paged;
      sc.toggleClass("cp-scroll-paged", paged);
      if (!paged) return;
      this.colStep = colW + GAP;
      this.nCols = n;
      this.pageStep = n * this.colStep;
      song.style.setProperty("--cp-page-width", n * colW + (n - 1) * GAP + "px");
      song.style.setProperty("--cp-col-height", H + "px");
      // the horizontal scrollbar takes some height: shrink so nothing scrolls vertically
      const over = sc.scrollHeight - sc.clientHeight;
      if (over > 0) song.style.setProperty("--cp-col-height", H - over + "px");
    };
    const pageIt = () => {
      apply(best.c, true);
      // count the columns; a marker lets the last page scroll to a column boundary too
      const left = song.getBoundingClientRect().left + PAD_X;
      let right = 0;
      for (const l of song.querySelectorAll(".cp-line, .cp-section-label, .cp-comment, .cp-raw")) right = Math.max(right, l.getBoundingClientRect().right);
      this.totalColumns = Math.max(this.nCols, Math.ceil((right - left - 2) / this.colStep));
      this.maxColumn = this.totalColumns - this.nCols;
      this.endMark = sc.createDiv("cp-endmark");
      this.endMark.style.left = this.maxColumn * this.colStep + sc.clientWidth - 1 + "px";
      this.goToColumn(keepCol, true);
    };
    if (best.screens > 1) return pageIt();
    // fits on one screen by estimate; if the real layout still overflows, add a column, else page
    for (let n = best.c; n <= maxCols; n++) {
      apply(n, false);
      if (sc.scrollHeight <= sc.clientHeight + 1) return;
    }
    pageIt();
  }

  // ------------------------------------------------------------- paging
  // Paged columns scroll sideways in whole columns: a swipe turns a page (all visible columns)
  // and snaps, a tap turns one column (left third: back, elsewhere: forward), the mouse wheel
  // turns one column per notch. The scroller itself has overflow hidden; everything goes through here.

  setupPaging() {
    const sc = this.scrollEl;
    this.registerDomEvent(sc, "pointerdown", (e) => this.swipeStart(e));
    this.registerDomEvent(sc, "pointermove", (e) => this.swipeMove(e));
    this.registerDomEvent(sc, "pointerup", (e) => this.swipeEnd(e, false));
    this.registerDomEvent(sc, "pointercancel", (e) => this.swipeEnd(e, true));
    // keep Obsidian's mobile sidebar swipe out of page swipes (except from the screen edges)
    const guard = (e) => {
      const x = e.touches[0]?.clientX ?? 0;
      if (this.paged && x > 30 && x < window.innerWidth - 30) e.stopPropagation();
    };
    this.registerDomEvent(sc, "touchstart", guard, { passive: true });
    this.registerDomEvent(sc, "touchmove", guard, { passive: true });
    this.registerDomEvent(sc, "wheel", (e) => {
      if (!this.paged || e.ctrlKey) return;
      e.preventDefault();
      const now = performance.now();
      if (now < (this.wheelLock ?? 0)) return;
      const d = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * (e.deltaMode ? 40 : 1);
      this.wheelAcc = (now - (this.wheelT ?? 0) > 400 ? 0 : this.wheelAcc ?? 0) + d;
      this.wheelT = now;
      if (Math.abs(this.wheelAcc) < 40) return;
      this.turnColumn(Math.sign(this.wheelAcc));
      this.wheelAcc = 0;
      this.wheelLock = now + 280;
    }, { passive: false });
    // anything else that scrolls (keyboard focus, scrollIntoView, find) ends on a column
    this.registerDomEvent(sc, "scroll", () => {
      if (!this.paged || this.anim || this.swipe?.moving) return;
      window.clearTimeout(this.snapTimer);
      this.snapTimer = window.setTimeout(() => this.paged && !this.anim && !this.swipe?.moving && this.goToColumn(this.currentColumn()), 150);
    });
  }

  swipeStart(e) {
    if (!this.paged || !e.isPrimary || e.button > 0) return;
    if (e.target.closest(".cp-pop, .cp-selbar")) return;
    if (this.mode === "edit" && e.target.closest(".cp-chord")) return; // chord drag
    this.stopAnim();
    this.swipe = { id: e.pointerId, x: e.clientX, y: e.clientY, left: this.scrollEl.scrollLeft, touch: e.pointerType !== "mouse", moving: false, samples: [[e.timeStamp, e.clientX]] };
  }

  swipeMove(e) {
    const s = this.swipe;
    if (!s || e.pointerId !== s.id) return;
    const dx = e.clientX - s.x, dy = e.clientY - s.y;
    if (!s.moving) {
      if (!s.touch || Math.hypot(dx, dy) < 8) return;
      s.moving = true;
      this.drag = null; // not a tap to add a chord
      this.closePop();
      this.scrollEl.setPointerCapture(e.pointerId);
    }
    this.scrollEl.scrollLeft = s.left - dx;
    s.samples.push([e.timeStamp, e.clientX]);
    while (s.samples.length > 2 && e.timeStamp - s.samples[0][0] > 100) s.samples.shift();
  }

  swipeEnd(e, cancelled) {
    const s = this.swipe;
    if (!s || e.pointerId !== s.id) return;
    this.swipe = null;
    const dx = e.clientX - s.x;
    if (s.moving) {
      const [t0, x0] = s.samples[0];
      const v = e.timeStamp > t0 ? (e.clientX - x0) / (e.timeStamp - t0) : 0; // px/ms, + = finger to the right
      let pages = Math.round(-dx / this.pageStep);
      if (!cancelled && pages === 0 && (Math.abs(v) > 0.25 || Math.abs(dx) > 60)) pages = dx < 0 ? 1 : -1;
      return this.goToColumn(Math.round(s.left / this.colStep) + pages * this.nCols);
    }
    if (cancelled || this.mode !== "view" || Math.hypot(dx, e.clientY - s.y) > 8) return;
    if (!(window.getSelection()?.isCollapsed ?? true)) return; // was selecting text
    const r = this.scrollEl.getBoundingClientRect();
    this.turnColumn(e.clientX < r.left + r.width / 3 ? -1 : 1);
  }

  currentColumn() {
    return Math.round(this.scrollEl.scrollLeft / this.colStep);
  }

  turnColumn(dir) {
    this.goToColumn(this.currentColumn() + dir);
  }

  goToColumn(i, instant = false) {
    const target = Math.max(0, Math.min(this.maxColumn, i)) * this.colStep;
    if (instant) { this.stopAnim(); this.scrollEl.scrollLeft = target; return; }
    this.animateTo(target);
  }

  animateTo(x) {
    const sc = this.scrollEl;
    this.stopAnim();
    const from = sc.scrollLeft, d = x - from;
    if (Math.abs(d) < 1) { sc.scrollLeft = x; this.updatePager(); return; }
    const dur = Math.min(380, 160 + Math.abs(d) * 0.25), t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / dur);
      sc.scrollLeft = from + d * (1 - Math.pow(1 - p, 3));
      this.anim = p < 1 ? window.requestAnimationFrame(step) : null;
      if (!this.anim) this.updatePager();
    };
    this.anim = window.requestAnimationFrame(step);
  }

  stopAnim() {
    if (this.anim) window.cancelAnimationFrame(this.anim);
    this.anim = null;
  }

  updatePager() {
    if (!this.pagerEl) return;
    const pages = this.paged ? Math.ceil(this.totalColumns / this.nCols) : 1;
    this.pagerEl.toggle(pages > 1);
    this.fsPagerLabel?.toggle(pages > 1);
    if (pages <= 1) return;
    const first = this.currentColumn();
    const label = `${first >= this.maxColumn ? pages : Math.min(pages, Math.floor(first / this.nCols) + 1)}/${pages}`;
    this.fsPagerLabel?.setText(label);
    this.pagerLabel.setText(`${first >= this.maxColumn ? pages : Math.min(pages, Math.floor(first / this.nCols) + 1)}/${pages}`);
  }

  /** Turn one page (paged columns) or scroll one screen. */
  page(dir) {
    const sc = this.scrollEl;
    if (this.paged) this.goToColumn(this.currentColumn() + dir * this.nCols);
    else sc.scrollBy({ top: dir * (sc.clientHeight - 40), behavior: "smooth" });
  }

  chordNames() {
    return this.doc.lines.filter((l) => l.type === "lyric").flatMap((l) => l.chords.map((c) => c.name));
  }

  /** {key, declared}: from {key: …} or guessed from the chords. */
  currentKey() {
    const d = this.doc.lines.find((l) => l.type === "directive" && l.name === "key");
    const k = d && th.parseKey(d.value ?? "");
    if (k) return { key: k, declared: true };
    return { key: th.detectKey(this.chordNames()), declared: false };
  }

  viewOffset() { return (this.file && this.plugin.settings.viewTranspose[this.file.path]) || 0; }

  viewTransposer() {
    const off = this.viewOffset();
    const { key } = this.currentKey();
    if (!off || !key) return null;
    return th.transposer(key, th.shiftKey(key, off));
  }

  async setViewOffset(semis) {
    if (!this.file) return;
    const v = ((semis % 12) + 18) % 12 - 6; // keep within −6…+5
    if (v) this.plugin.settings.viewTranspose[this.file.path] = v;
    else delete this.plugin.settings.viewTranspose[this.file.path];
    await this.plugin.saveSettings();
    this.refresh();
  }

  renderToolbar() {
    const bar = this.toolbarEl;
    bar.empty();
    if (this.mode === "source") { bar.hide(); return; }
    bar.show();
    const s = this.plugin.settings;
    const g = s.german;
    const { key, declared } = this.currentKey();
    const view = this.mode === "view";
    const off = view ? this.viewOffset() : 0;
    const shown = key && off ? th.shiftKey(key, off) : key;

    const keyGroup = bar.createDiv("cp-group");
    if (view || !key) {
      keyGroup.createSpan({ cls: "cp-label", text: key ? th.keyName(shown, g) : "No chords" });
      if (key && off) keyGroup.createSpan({ cls: "cp-muted", text: `(written in ${th.keyName(key, g)})` });
      else if (key && !declared) keyGroup.createSpan({ cls: "cp-muted", text: "(guessed)" });
    } else {
      keyGroup.createSpan({ cls: "cp-label", text: "Key" });
      const sel = keyGroup.createEl("select", { cls: "dropdown" });
      keyOptions(sel, key, g);
      sel.onchange = () => { const k = th.parseKey(sel.value); if (k) this.change((doc) => setKeyDirective(doc, k)); };
      if (!declared) {
        const b = keyGroup.createEl("button", { cls: "cp-link", text: "Guessed, save" });
        b.title = "Write {key: …} into the file";
        b.onclick = () => this.change((doc) => setKeyDirective(doc, key));
      }
    }
    if (shown) keyGroup.append(signatureEl(shown, s.clef, g, () => {
      s.clef = s.clef === "bass" ? "treble" : "bass";
      this.plugin.saveSettings();
      this.renderToolbar();
    }));

    if (key) {
      const tr = bar.createDiv("cp-group");
      const down = tr.createEl("button", { text: "−½" });
      down.title = view ? "Show a semitone lower (file unchanged)" : "Transpose the song a semitone down";
      tr.createSpan({ cls: "cp-label", text: view ? "Play in" : "Transpose" });
      const sel = tr.createEl("select", { cls: "dropdown" });
      for (const k of th.commonKeys(key.minor)) {
        const o = sel.createEl("option", { text: th.keyName(k, g) + (th.pc(k.tonic) === th.pc(key.tonic) ? (view ? " (original)" : "") : "") });
        o.value = th.keyValue(k);
      }
      sel.value = [...sel.options].find((o) => th.pc(th.parseKey(o.value).tonic) === th.pc(shown.tonic))?.value ?? "";
      const up = tr.createEl("button", { text: "+½" });
      up.title = view ? "Show a semitone higher (file unchanged)" : "Transpose the song a semitone up";
      if (view) {
        down.onclick = () => this.setViewOffset(off - 1);
        up.onclick = () => this.setViewOffset(off + 1);
        sel.onchange = () => this.setViewOffset(th.pc(th.parseKey(sel.value).tonic) - th.pc(key.tonic));
        if (off) {
          const reset = tr.createEl("button", { text: "Original" });
          reset.onclick = () => this.setViewOffset(0);
        }
      } else {
        down.onclick = () => this.transposeFile(th.shiftKey(key, -1));
        up.onclick = () => this.transposeFile(th.shiftKey(key, 1));
        sel.onchange = () => this.transposeFile(th.parseKey(sel.value));
      }
    }

    const opts = bar.createDiv("cp-group");
    toggle(opts, "Chord tones", s.tones, "Show the notes of every chord", (v) => { s.tones = v; this.plugin.saveSettings(); this.plugin.refreshViews(); });
    toggle(opts, "Columns", s.columns, "Use the full width: several columns instead of scrolling down", (v) => { s.columns = v; this.plugin.saveSettings(); this.plugin.refreshViews(); });
    toggle(opts, "German names", s.german, "H, B, Fis, fis-Moll for tones and keys", (v) => { s.german = v; this.plugin.saveSettings(); this.plugin.refreshViews(); });

    const right = bar.createDiv("cp-group cp-right");
    this.pagerEl = right.createDiv("cp-pager");
    iconButton(this.pagerEl, "chevron-left", "Previous page (PageUp)", () => this.page(-1));
    this.pagerLabel = this.pagerEl.createSpan("cp-muted");
    iconButton(this.pagerEl, "chevron-right", "Next page (PageDown / Space)", () => this.page(1));
    this.pagerEl.hide();
    const tools = (parent) => {
      if (view) {
        iconButton(parent, "zoom-out", "Smaller text", () => this.fontSize(-1));
        iconButton(parent, "zoom-in", "Larger text", () => this.fontSize(1));
      } else {
        iconButton(parent, "undo-2", "Undo (Ctrl+Z)", () => this.undo()).disabled = !this.undoStack.length;
        iconButton(parent, "redo-2", "Redo (Ctrl+Shift+Z)", () => this.redo()).disabled = !this.redoStack.length;
      }
    };
    tools(right);
    iconButton(right, "maximize", "Fullscreen", () => this.setFullscreen(true));

    const fs = this.fsBarEl;
    fs.empty();
    this.fsPagerLabel = fs.createSpan("cp-muted cp-fs-page");
    tools(fs);
    iconButton(fs, "minimize", "Exit fullscreen (Esc)", () => this.setFullscreen(false));
    this.registerDomEvent(fs, "pointerdown", (e) => e.stopPropagation());
  }

  /** Fullscreen: real fullscreen where the platform allows it, and in any case the view covers the whole app window. */
  async setFullscreen(on) {
    if (!this.contentEl || !!on === !!this.fullscreen) return;
    this.fullscreen = !!on;
    this.contentEl.toggleClass("cp-fullscreen", this.fullscreen);
    if (this.fullscreen) {
      this.realFullscreen = false;
      try {
        if (this.contentEl.requestFullscreen && !this.contentEl.doc.fullscreenElement) {
          await this.contentEl.requestFullscreen({ navigationUI: "hide" });
          this.realFullscreen = this.contentEl.doc.fullscreenElement === this.contentEl;
        }
      } catch { /* not allowed here (e.g. iPhone): the in-app overlay still covers the window */ }
    } else if (this.contentEl.doc.fullscreenElement === this.contentEl) {
      await this.contentEl.doc.exitFullscreen().catch(() => {});
    }
    this.renderToolbar();
    this.onResize();
    this.contentEl.focus({ preventScroll: true });
  }

  async fontSize(d) {
    const s = this.plugin.settings;
    s.viewFontSize = Math.max(12, Math.min(40, s.viewFontSize + d * 2));
    await this.plugin.saveSettings();
    this.refresh();
  }

  // ---------------------------------------------------- changes & undo

  change(fn) {
    const before = cp.serialize(this.doc);
    fn(this.doc);
    const after = cp.serialize(this.doc);
    if (after !== before) {
      this.undoStack.push(before);
      if (this.undoStack.length > 300) this.undoStack.shift();
      this.redoStack = [];
      this.data = after;
      this.requestSave();
    }
    this.refresh();
  }

  restore(text) {
    this.doc = cp.parse(text);
    this.data = text;
    this.sel = null;
    this.closePop();
    this.requestSave();
    this.refresh();
  }
  undo() { if (this.undoStack.length) { this.redoStack.push(cp.serialize(this.doc)); this.restore(this.undoStack.pop()); } }
  redo() { if (this.redoStack.length) { this.undoStack.push(cp.serialize(this.doc)); this.restore(this.redoStack.pop()); } }

  transposeFile(target) {
    const { key, declared } = this.currentKey();
    if (!key || !target || (th.pc(key.tonic) === th.pc(target.tonic) && key.minor === target.minor)) return;
    const tr = th.transposer(key, target);
    this.change((doc) => {
      for (const l of doc.lines) if (l.type === "lyric") for (const c of l.chords) c.name = tr(c.name);
      if (declared) setKeyDirective(doc, target);
    });
    new Notice(`Transposed to ${th.keyName(target, this.plugin.settings.german)}`);
  }

  // --------------------------------------------------------- selection

  line(li) { return this.doc.lines[li]; }

  select(li, ci) {
    this.sel = li == null ? null : { li, ci };
    this.refresh();
    this.selectedEl()?.scrollIntoView({ block: "nearest", inline: "nearest" });
    this.positionFloating();
  }

  selectedEl() {
    return this.sel ? this.songEl.querySelector(`.cp-chord[data-li="${this.sel.li}"][data-ci="${this.sel.ci}"]`) : null;
  }

  moveSelected(toLi, pos) {
    const { li, ci } = this.sel;
    let idx;
    this.change(() => { idx = cp.moveChord(this.line(li), ci, this.line(toLi), pos); });
    this.select(toLi, idx);
  }

  nudge(kind, dir) {
    if (!this.sel) return;
    const line = this.line(this.sel.li);
    const chord = line.chords[this.sel.ci];
    if (!chord) return;
    const pos = Math.min(chord.pos, line.text.length);
    if (kind === "line") {
      const lines = this.doc.lines;
      for (let i = this.sel.li + dir; i >= 0 && i < lines.length; i += dir) {
        if (lines[i].type === "lyric") return this.moveSelected(i, Math.min(pos, lines[i].text.length));
      }
      return;
    }
    const np = kind === "word" ? cp.wordJump(line.text, pos, dir) : pos + dir;
    if (np >= 0 && np <= line.text.length && np !== pos) this.moveSelected(this.sel.li, np);
  }

  removeSelected() {
    if (!this.sel) return;
    const { li, ci } = this.sel;
    this.change(() => cp.removeChord(this.line(li), ci));
    const n = this.line(li).chords.length;
    n ? this.select(li, Math.min(ci, n - 1)) : this.select(null);
  }

  allChordRefs() {
    const out = [];
    this.doc.lines.forEach((l, li) => { if (l.type === "lyric") l.chords.forEach((_, ci) => out.push({ li, ci })); });
    return out;
  }

  // ---------------------------------------------------------- floating UI

  buildSelBar() {
    const b = this.selBarEl;
    this.selLabel = b.createSpan("cp-selbar-label");
    const btn = (icon, label, fn) => iconButton(b, icon, label, (e) => { e.preventDefault(); fn(); this.contentEl.focus({ preventScroll: true }); });
    btn("chevrons-left", "Previous word (Shift+←)", () => this.nudge("word", -1));
    btn("chevron-left", "One letter left (←)", () => this.nudge("char", -1));
    btn("chevron-right", "One letter right (→)", () => this.nudge("char", 1));
    btn("chevrons-right", "Next word (Shift+→)", () => this.nudge("word", 1));
    btn("arrow-up", "Line above (↑)", () => this.nudge("line", -1));
    btn("arrow-down", "Line below (↓)", () => this.nudge("line", 1));
    btn("pencil", "Change chord (Enter)", () => this.sel && this.openPop({ mode: "edit", ...this.sel }));
    btn("trash-2", "Remove chord (Del)", () => this.removeSelected());
    this.registerDomEvent(b, "pointerdown", (e) => e.stopPropagation());
  }

  buildPop() {
    const p = this.popEl;
    const form = p.createEl("form", { cls: "cp-pop-form" });
    this.popInput = form.createEl("input", { type: "text", attr: { autocomplete: "off", autocapitalize: "off", spellcheck: "false", placeholder: "Chord, e.g. Em" } });
    this.popOk = form.createEl("button", { cls: "mod-cta", text: "Add", attr: { type: "submit" } });
    this.popDel = form.createEl("button", { cls: "mod-warning", text: "Remove", attr: { type: "button" } });
    const lab = p.createEl("label", { cls: "cp-pop-german" });
    this.popGerman = lab.createEl("input", { type: "checkbox" });
    lab.appendText(" German names (h→Bm, B→Bb, fis→F#m)");
    this.popPalette = p.createDiv("cp-pop-palette");
    form.addEventListener("submit", (e) => { e.preventDefault(); this.applyPop(this.popInput.value); });
    this.popDel.onclick = () => { const pp = this.pop; this.closePop(); if (pp?.mode === "edit") { this.sel = { li: pp.li, ci: pp.ci }; this.removeSelected(); } };
    this.popGerman.onchange = () => { this.plugin.settings.germanInput = this.popGerman.checked; this.plugin.saveSettings(); };
    this.popInput.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); this.closePop(); this.contentEl.focus(); } });
  }

  unlistenOutside() {
    this.outsideDoc?.removeEventListener("pointerdown", this.outsidePointer, true);
    this.outsideDoc = null;
  }

  openPop(p) {
    this.pop = p;
    this.unlistenOutside();
    this.outsideDoc = this.contentEl.doc;
    this.outsideDoc.addEventListener("pointerdown", this.outsidePointer, true);
    const edit = p.mode === "edit";
    this.popInput.value = edit ? this.line(p.li).chords[p.ci].name : this.plugin.lastChord ?? "";
    this.popOk.setText(edit ? "Change" : "Add");
    this.popDel.toggle(edit);
    this.popGerman.checked = this.plugin.settings.germanInput;
    this.popPalette.empty();
    for (const name of cp.chordPalette(this.doc).slice(0, 24)) {
      const b = this.popPalette.createEl("button", { text: name, attr: { type: "button" } });
      b.onclick = () => this.applyPop(name, false);
    }
    this.popEl.show();
    this.positionFloating();
    this.popInput.focus();
    this.popInput.select();
  }

  closePop() {
    this.pop = null;
    this.unlistenOutside();
    this.popEl?.hide();
    this.songEl?.querySelectorAll(".cp-ch.is-target").forEach((e) => e.removeClass("is-target"));
  }

  applyPop(name, convert = this.plugin.settings.germanInput) {
    const p = this.pop;
    if (!p) return;
    name = name.trim().replace(/^\[|\]$/g, "");
    this.closePop();
    if (!name) { if (p.mode === "edit") { this.sel = { li: p.li, ci: p.ci }; this.removeSelected(); } return; }
    if (convert) name = cp.germanToEnglish(name);
    this.plugin.lastChord = name;
    if (p.mode === "edit") {
      this.change(() => { this.line(p.li).chords[p.ci].name = name; });
      this.select(p.li, p.ci);
    } else {
      let idx;
      this.change(() => { idx = cp.insertChord(this.line(p.li), p.pos, name); });
      this.select(p.li, idx);
    }
    this.contentEl.focus({ preventScroll: true });
  }

  /** Place the chord popover and the selection toolbar next to their targets. */
  positionFloating() {
    if (!this.scrollEl) return;
    const base = this.scrollEl.getBoundingClientRect();
    const place = (elm, r, below) => {
      const w = elm.offsetWidth;
      const sl = this.scrollEl.scrollLeft;
      const left = sl + Math.max(4, Math.min(r.left - base.left - 8, this.scrollEl.clientWidth - w - 4));
      const top = below ? r.bottom - base.top + this.scrollEl.scrollTop + 6
        : r.top - base.top + this.scrollEl.scrollTop - elm.offsetHeight - 6;
      elm.style.left = left + "px";
      elm.style.top = Math.max(this.scrollEl.scrollTop + 2, top) + "px";
    };
    if (this.pop) {
      const a = this.pop.mode === "edit"
        ? this.songEl.querySelector(`.cp-chord[data-li="${this.pop.li}"][data-ci="${this.pop.ci}"]`)
        : this.songEl.querySelector(`.cp-line[data-li="${this.pop.li}"] .cp-ch[data-pos="${this.pop.pos}"]`);
      if (!a) return this.closePop();
      if (this.pop.mode === "add") a.addClass("is-target");
      place(this.popEl, a.getBoundingClientRect(), true);
    }
    const sel = this.mode === "edit" && !this.drag?.moving ? this.selectedEl() : null;
    this.selBarEl.toggle(!!sel);
    if (sel) this.selLabel.setText(this.line(this.sel.li).chords[this.sel.ci]?.name ?? "");
  }

  // -------------------------------------------------------- pointer / drag

  hitTest(x, y) {
    let lineEl = this.contentEl.doc.elementFromPoint(x, y)?.closest?.(".cp-line");
    if (lineEl && !this.songEl.contains(lineEl)) lineEl = null;
    if (!lineEl) {
      let best = null;
      for (const l of this.songEl.querySelectorAll(".cp-line")) {
        const r = l.getBoundingClientRect();
        const d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
        if (d < 14 && (!best || d < best.d)) best = { l, d };
      }
      lineEl = best?.l;
    }
    if (!lineEl) return null;
    let best = null;
    for (const c of lineEl.querySelectorAll(".cp-ch")) {
      const r = c.getBoundingClientRect();
      const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
      const dy = y < r.top ? (r.top - y) * 0.5 : y > r.bottom ? (y - r.bottom) * 1.5 : 0;
      const score = dy * 3 + dx;
      if (!best || score < best.score) best = { c, score };
    }
    return best ? { li: +lineEl.dataset.li, pos: +best.c.dataset.pos, el: best.c } : null;
  }

  onPointerDown(e) {
    if (this.mode !== "edit" || e.button !== 0) return;
    const chordEl = e.target.closest(".cp-chord");
    if (chordEl) {
      e.preventDefault(); // no text selection / native drag …
      this.contentEl.focus({ preventScroll: true }); // … but keep keyboard focus in the view
      this.drag = { li: +chordEl.dataset.li, ci: +chordEl.dataset.ci, x: e.clientX, y: e.clientY, el: chordEl, moving: false, target: null };
      chordEl.setPointerCapture(e.pointerId);
      return;
    }
    if (e.target.closest(".cp-line")) this.drag = { add: true, x: e.clientX, y: e.clientY };
  }

  onPointerMove(e) {
    const d = this.drag;
    if (!d || d.add) return;
    if (!d.moving && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
    if (!d.moving) {
      d.moving = true;
      this.closePop();
      this.selBarEl.hide();
      d.el.addClass("is-dragging");
      d.ghost = this.contentEl.doc.body.createDiv({ cls: "cp-ghost", text: this.line(d.li).chords[d.ci].name });
    }
    d.ghost.style.left = e.clientX + "px";
    d.ghost.style.top = e.clientY + "px";
    this.songEl.querySelectorAll(".cp-ch.is-drop").forEach((c) => c.removeClass("is-drop"));
    d.target = this.hitTest(e.clientX, e.clientY);
    d.target?.el.addClass("is-drop");
    const r = this.scrollEl.getBoundingClientRect();
    if (e.clientY < r.top + 30) this.scrollEl.scrollTop -= 12;
    else if (e.clientY > r.bottom - 30) this.scrollEl.scrollTop += 12;
    if (this.paged && !this.anim && e.clientX > r.right - 30) this.turnColumn(1);
    else if (this.paged && !this.anim && e.clientX < r.left + 30) this.turnColumn(-1);
  }

  onPointerUp(e) {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    d.ghost?.remove();
    this.songEl.querySelectorAll(".cp-ch.is-drop").forEach((c) => c.removeClass("is-drop"));
    if (d.add) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) return; // scrolling or selecting text
      const hit = this.hitTest(e.clientX, e.clientY);
      if (hit) { this.sel = null; this.refresh(); this.openPop({ mode: "add", li: hit.li, pos: hit.pos }); }
      return;
    }
    d.el.removeClass("is-dragging");
    if (!d.moving) { this.closePop(); this.contentEl.focus({ preventScroll: true }); this.select(d.li, d.ci); return; }
    if (d.target) { this.sel = { li: d.li, ci: d.ci }; this.moveSelected(d.target.li, d.target.pos); }
    else this.refresh();
  }

  cancelDrag() {
    this.drag?.ghost?.remove();
    this.drag = null;
    this.refresh();
  }

  // ------------------------------------------------------------- keyboard

  onKey(e) {
    if (e.key === "Escape" && this.fullscreen && !this.pop && !(this.mode === "edit" && this.sel)) {
      e.preventDefault();
      this.setFullscreen(false);
      return;
    }
    if (["PageDown", "PageUp", " "].includes(e.key) && this.mode === "view" && !e.target.matches("input, select, textarea")) {
      e.preventDefault();
      this.page(e.key === "PageUp" || (e.key === " " && e.shiftKey) ? -1 : 1);
      return;
    }
    if (["ArrowLeft", "ArrowRight"].includes(e.key) && this.mode === "view" && this.paged && !e.target.matches("input, select, textarea")) {
      e.preventDefault();
      this.turnColumn(e.key === "ArrowLeft" ? -1 : 1);
      return;
    }
    if (this.mode !== "edit") return;
    if (e.target.closest(".cp-pop, .cp-toolbar") || e.target.matches("input, textarea, select")) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? this.redo() : this.undo(); return; }
    if (mod && e.key.toLowerCase() === "y") { e.preventDefault(); this.redo(); return; }
    if (mod || e.altKey) return;
    if (e.key === "Tab") {
      const refs = this.allChordRefs();
      if (!refs.length) return;
      e.preventDefault();
      let i = this.sel ? refs.findIndex((r) => r.li === this.sel.li && r.ci === this.sel.ci) : -1;
      i = (i + (e.shiftKey ? -1 : 1) + refs.length) % refs.length;
      this.select(refs[i].li, refs[i].ci);
      return;
    }
    if (!this.sel) return;
    const keys = {
      ArrowLeft: () => this.nudge(e.shiftKey ? "word" : "char", -1),
      ArrowRight: () => this.nudge(e.shiftKey ? "word" : "char", 1),
      ArrowUp: () => this.nudge("line", -1),
      ArrowDown: () => this.nudge("line", 1),
      Delete: () => this.removeSelected(),
      Backspace: () => this.removeSelected(),
      Enter: () => this.openPop({ mode: "edit", ...this.sel }),
      F2: () => this.openPop({ mode: "edit", ...this.sel }),
      Escape: () => this.select(null),
    };
    if (keys[e.key]) { e.preventDefault(); e.stopPropagation(); keys[e.key](); }
  }
}

// ------------------------------------------------------------- helpers

export function setKeyDirective(doc, key) {
  const value = th.keyValue(key);
  const line = { type: "directive", name: "key", value, raw: `{key: ${value}}` };
  const li = doc.lines.findIndex((l) => l.type === "directive" && l.name === "key");
  if (li >= 0) doc.lines[li] = line;
  else {
    const ti = doc.lines.findIndex((l) => l.type === "directive" && l.name === "title");
    doc.lines.splice(ti >= 0 ? ti + 1 : 0, 0, line);
  }
}

function keyOptions(select, current, german) {
  for (const minor of current.minor ? [true, false] : [false, true]) {
    const grp = select.createEl("optgroup", { attr: { label: minor ? "minor" : "major" } });
    for (const k of th.commonKeys(minor)) grp.createEl("option", { text: th.keyName(k, german), value: th.keyValue(k) });
  }
  const v = th.keyValue(current);
  if (![...select.options].some((o) => o.value === v)) select.prepend(createEl("option", { text: th.keyName(current, german), value: v }));
  select.value = v;
}

function toggle(parent, label, value, title, onChange) {
  const l = parent.createEl("label", { cls: "cp-toggle", attr: { title } });
  const cb = l.createEl("input", { type: "checkbox" });
  cb.checked = value;
  cb.onchange = () => onChange(cb.checked);
  l.appendText(" " + label);
  return l;
}

function iconButton(parent, icon, label, onClick) {
  const b = parent.createEl("button", { cls: "clickable-icon cp-icon-btn", attr: { "aria-label": label, type: "button" } });
  setIcon(b, icon);
  b.onclick = onClick;
  return b;
}

// accidental positions in half-steps above the bottom staff line (treble clef)
const SHARP_POS = [8, 5, 9, 6, 3, 7, 4];
const FLAT_POS = [4, 7, 3, 6, 2, 5, 1];

/** Key signature: small staff + ♯♯♯ + note names. Click switches treble / bass clef. */
function signatureEl(key, clef, german, onClick) {
  const sig = th.keySignature(key);
  const wrap = createSpan({ cls: "cp-sig" });
  wrap.title = `${th.keyName(key, german)}: ${sig.count ? sig.count + (sig.type === "#" ? " sharp" : " flat") + (sig.count > 1 ? "s" : "") : "no accidentals"} — click for ${clef === "bass" ? "treble" : "bass"} clef`;
  wrap.onclick = onClick;
  const NS = "http://www.w3.org/2000/svg";
  const gap = 6, top = 7, w = 30 + Math.max(sig.count, 1) * 10, h = top * 2 + gap * 4;
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("width", w);
  svg.setAttribute("height", h);
  for (let i = 0; i < 5; i++) {
    const l = document.createElementNS(NS, "line");
    l.setAttribute("x1", 0); l.setAttribute("x2", w);
    l.setAttribute("y1", top + i * gap); l.setAttribute("y2", top + i * gap);
    svg.append(l);
  }
  const c = document.createElementNS(NS, "text");
  c.setAttribute("class", "cp-clef");
  c.setAttribute("x", 1); c.setAttribute("y", h - 1);
  c.textContent = clef === "bass" ? "bass" : "treble";
  svg.append(c);
  const shift = clef === "bass" ? -2 : 0;
  const pos = sig.type === "#" ? SHARP_POS : FLAT_POS;
  for (let i = 0; i < sig.count; i++) {
    const t = document.createElementNS(NS, "text");
    const y = top + gap * 4 - (pos[i] + shift) * (gap / 2);
    t.setAttribute("x", 26 + i * 10);
    t.setAttribute("y", y + (sig.type === "#" ? 6 : 4));
    t.textContent = sig.type === "#" ? "♯" : "♭";
    svg.append(t);
  }
  wrap.append(svg);
  wrap.createSpan({ cls: "cp-sig-text", text: sig.count ? (sig.type === "#" ? "♯" : "♭").repeat(sig.count) : "no ♯/♭" });
  if (sig.count) wrap.createSpan({ cls: "cp-muted", text: sig.notes.map((n) => th.prettyNote(n, german)).join(" ") });
  return wrap;
}

export { Platform };
