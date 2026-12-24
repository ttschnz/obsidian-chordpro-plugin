// The view for .cho files. Three modes, like Obsidian's own:
//   view   – read only; transpose / chord tones / German names / numbers change only the display
//   edit   – click to add chords, drag / keys to move, rename, remove (saved to the file)
//   source – the ChordPro text in a CodeMirror editor
import { TextFileView, Platform, setIcon, Notice } from "obsidian";
import type { ViewStateResult, WorkspaceLeaf } from "obsidian";
import * as cp from "./chordpro.ts";
import * as th from "./theory.ts";
import { renderSong } from "./render.ts";
import type { ChordRef } from "./render.ts";
import { createSourceEditor } from "./source-editor.ts";
import type { SourceEditor } from "./source-editor.ts";
import { SONG_MODES, DEFAULT_SETTINGS } from "./settings.ts";
import type { Clef, SongMode } from "./settings.ts";
import { isRecord } from "./util.ts";
import { ui } from "./i18n/index.ts";
import type ChordProPlugin from "./main.ts";

export const VIEW_TYPE = "chordpro-song";
export const EXTENSIONS = ["cho", "chordpro", "chopro", "crd"];

/** The chord popover: changing a chord, or adding one before letter `pos` of line `li`. */
type PopState = { mode: "edit"; li: number; ci: number } | { mode: "add"; li: number; pos: number };

/** A letter under the pointer: line index, letter position and its element. */
interface Hit {
  li: number;
  pos: number;
  el: HTMLElement;
}

/** Pointer gestures in edit mode: dragging a chord, or a tap on a line that may add one. */
type Drag =
  | { add: false; li: number; ci: number; x: number; y: number; el: HTMLElement; moving: boolean; target: Hit | null; ghost?: HTMLElement }
  | { add: true; x: number; y: number; moving: false };

/** A touch swipe over paged columns; samples are [timeStamp, clientX]. */
interface Swipe {
  id: number;
  x: number;
  y: number;
  left: number;
  touch: boolean;
  moving: boolean;
  samples: [number, number][];
}

/** The song while it is distributed over column elements (see buildColumns). */
interface ColumnLayout {
  /** the `.cp-cols` row with the columns */
  row: HTMLElement;
  /** the song's own children as rendered, in order */
  blocks: Element[];
  /** split sections and their continuations in later columns */
  pieces: [Element, HTMLElement][];
}

/** Items a column break can't go between, with their extent measured in one column. */
interface Chunk {
  items: { el: Element; sec: Element | null }[];
  top: number;
  bottom: number;
}

// columns: gap between columns (the rule is in its middle), padding of the song
const GAP = 40, PAD_X = 24, PAD_Y = 16;
/** What is drawn of a song (text, chords, labels), as opposed to the boxes around it. */
const INK = ".cp-title, .cp-subtitle, .cp-meta, .cp-comment, .cp-directive, .cp-raw, .cp-section-label, .cp-word";

const isSongMode = (v: unknown): v is SongMode => SONG_MODES.some((m) => m === v);
// (no instanceof: elements of pop-out windows come from another window's constructors)
const isNode = (t: EventTarget | null): t is Node => !!t && "nodeType" in t;
const isElement = (t: EventTarget | null): t is Element => isNode(t) && t.nodeType === Node.ELEMENT_NODE;
/** The element an event is aimed at, or null. */
const targetEl = (e: Event): Element | null => (isElement(e.target) ? e.target : null);

export class ChordProView extends TextFileView {
  plugin: ChordProPlugin;
  doc: cp.SongDoc;
  mode: SongMode;
  lastEditMode: SongMode = "edit";
  sel: ChordRef | null = null;
  pop: PopState | null = null;
  /** what the popover's field was filled with: a chord of the file, and its text in English or German names */
  popFill = { name: "", text: "", german: false };
  undoStack: string[] = [];
  redoStack: string[] = [];
  src: SourceEditor | null = null;
  srcEntry: string | null = null;
  drag: Drag | null = null;

  // created in onOpen()
  toolbarEl!: HTMLElement;
  scrollEl!: HTMLElement;
  songEl!: HTMLElement;
  popEl!: HTMLElement;
  srcEl!: HTMLElement;
  fsBarEl!: HTMLElement;
  selBarEl!: HTMLElement;
  readAction!: HTMLElement;
  srcAction!: HTMLElement;
  selLabel!: HTMLElement;
  popInput!: HTMLInputElement;
  popOk!: HTMLButtonElement;
  popDel!: HTMLButtonElement;
  popGerman!: HTMLInputElement;
  popGermanRow!: HTMLElement;
  popPalette!: HTMLElement;
  // created by renderToolbar()
  pagerEl: HTMLElement | null = null;
  pagerLabel: HTMLElement | null = null;
  fsPagerLabel: HTMLElement | null = null;

  // columns and paging (see layoutColumns)
  paged = false;
  colStep = 0;
  nCols = 1;
  pageStep = 0;
  totalColumns = 0;
  maxColumn = 0;
  endMark: HTMLElement | null = null;
  colLayout: ColumnLayout | null = null;
  anim: number | null = null;
  swipe: Swipe | null = null;
  wheelLock = 0;
  wheelAcc = 0;
  wheelT = 0;
  resizeTimer: number | undefined;
  snapTimer: number | undefined;

  fullscreen = false;
  realFullscreen = false;
  /** the song fits on the screen and is centred there (see centerOnScreen) */
  fitted = false;
  outsideDoc: Document | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: ChordProPlugin) {
    super(leaf);
    this.plugin = plugin;
    this.doc = cp.parse("");
    this.mode = plugin.settings.defaultMode;
  }

  getViewType(): string { return VIEW_TYPE; }
  override getIcon(): string { return "music"; }
  override getDisplayText(): string { return this.file?.basename ?? ui.view.untitled; }
  override canAcceptExtension(ext: string): boolean { return EXTENSIONS.includes(ext); }

  override getState(): Record<string, unknown> { return { ...super.getState(), mode: this.mode }; }
  override async setState(state: unknown, result: ViewStateResult): Promise<void> {
    if (isRecord(state) && isSongMode(state.mode)) this.mode = state.mode;
    await super.setState(state, result);
    this.applyMode();
  }

  /** `{ line }` (0-based, as in Markdown views) scrolls to that line and marks it briefly; used by the song search */
  override setEphemeralState(state: unknown): void {
    super.setEphemeralState(state);
    if (isRecord(state) && typeof state.line === "number") {
      const li = state.line;
      window.requestAnimationFrame(() => this.revealLine(li));
    }
  }

  revealLine(li: number): void {
    if (this.mode === "source") { this.src?.revealLine(li); return; }
    const el = this.songEl.querySelector<HTMLElement>(`.cp-line[data-li="${li}"]`);
    if (!el) return;
    if (!this.fitted) el.scrollIntoView({ block: "center", inline: "nearest" }); // fitted: all of it is on screen
    el.addClass("cp-found");
    window.setTimeout(() => el.removeClass("cp-found"), 1600);
  }

  // ------------------------------------------------------------ file data

  getViewData(): string {
    if (this.mode === "source" && this.src) return this.src.getText();
    return cp.serialize(this.doc);
  }

  setViewData(data: string, clear: boolean): void {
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

  clear(): void {
    this.doc = cp.parse("");
    this.undoStack = [];
    this.redoStack = [];
    this.sel = null;
  }

  // -------------------------------------------------------------- layout

  override async onOpen(): Promise<void> {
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
    this.readAction = this.addAction("book-open", ui.view.readingView, () => this.toggleReading());
    this.srcAction = this.addAction("code", ui.view.source, () => this.toggleSource());

    this.registerDomEvent(this.songEl, "pointerdown", (e) => this.onPointerDown(e));
    this.registerDomEvent(this.songEl, "pointermove", (e) => this.onPointerMove(e));
    this.registerDomEvent(this.songEl, "pointerup", (e) => this.onPointerUp(e));
    this.registerDomEvent(this.songEl, "pointercancel", () => this.cancelDrag());
    this.registerDomEvent(this.songEl, "dblclick", (e) => {
      const c = targetEl(e)?.closest<HTMLElement>(".cp-chord");
      if (c && this.mode === "edit") this.openPop({ mode: "edit", li: Number(c.dataset.li), ci: Number(c.dataset.ci) });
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
      if (this.fullscreen && this.realFullscreen && this.contentEl.doc.fullscreenElement !== this.contentEl) void this.setFullscreen(false);
    });
    this.register(() => this.unlistenOutside());
    this.buildPop();
    this.buildSelBar();
    this.applyMode();
  }

  override async onClose(): Promise<void> {
    this.stopAnim();
    if (this.fullscreen) void this.setFullscreen(false);
    this.src?.destroy();
    this.src = null;
  }

  override onResize(): void {
    window.clearTimeout(this.resizeTimer);
    this.resizeTimer = window.setTimeout(() => { this.layoutColumns(); this.updatePager(); this.positionFloating(); }, 60);
  }

  // --------------------------------------------------------------- modes

  setMode(mode: SongMode): void {
    if (mode === this.mode) return;
    if (this.mode === "source") this.leaveSource();
    if (mode !== "view") this.lastEditMode = mode;
    this.mode = mode;
    this.sel = mode === "edit" ? this.sel : null;
    this.closePop();
    this.applyMode();
    this.app.workspace.requestSaveLayout();
  }

  toggleReading(): void { this.setMode(this.mode === "view" ? this.lastEditMode : "view"); }
  toggleSource(): void { this.setMode(this.mode === "source" ? "edit" : "source"); }

  applyMode(): void {
    if (!this.songEl) return;
    const m = this.mode;
    this.contentEl.toggleClass("cp-mode-view", m === "view");
    this.contentEl.toggleClass("cp-mode-edit", m === "edit");
    this.contentEl.toggleClass("cp-mode-source", m === "source");
    setIcon(this.readAction, m === "view" ? "pencil" : "book-open");
    this.readAction.setAttr("aria-label", m === "view" ? ui.view.editChords : ui.view.readingView);
    this.srcAction.toggle(m !== "view");
    setIcon(this.srcAction, m === "source" ? "music" : "code");
    this.srcAction.setAttr("aria-label", m === "source" ? ui.view.chordEditing : ui.view.source);
    if (m === "source") this.enterSource();
    this.scrollEl.toggle(m !== "source");
    this.srcEl.toggle(m === "source");
    this.refresh();
    if (m === "edit") this.contentEl.focus({ preventScroll: true });
  }

  enterSource(): void {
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
  leaveSource(): void {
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

  refresh(): void {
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
      chordNumber: view ? this.viewNumbers() : null,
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
   * The columns are real elements (see buildColumns), not CSS multi-column.
   */
  layoutColumns(): void {
    this.unfit();
    this.layoutColumnsUnfitted();
    this.centerOnScreen();
  }

  private layoutColumnsUnfitted(): void {
    const song = this.songEl, sc = this.scrollEl;
    const keepCol = this.paged ? this.currentColumn() : 0; // stay on the same column across re-layouts
    this.flattenColumns();
    song.removeClass("cp-columns", "cp-paged");
    song.style.removeProperty("--cp-cols");
    song.style.removeProperty("--cp-col-width");
    song.style.removeProperty("--cp-page-width");
    song.style.removeProperty("--cp-col-height");
    sc.removeClass("cp-scroll-paged");
    this.endMark?.remove();
    this.paged = false;
    if (!this.plugin.settings.columns || this.mode === "source" || !sc.clientWidth) return;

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
    let best: { c: number; w: number; total: number; screens: number } | null = null;
    for (let c = 1; c <= maxCols; c++) {
      const w = Math.floor((W - (c - 1) * GAP) / c);
      song.style.setProperty("--cp-col-width", w + "px");
      const total = (song.scrollHeight - 2 * PAD_Y - title) * 1.08; // slack: sections don't split
      const screens = Math.ceil(total / (avail * c));
      if (!best || screens < best.screens) best = { c, w, total, screens };
    }
    if (best && best.c >= 2) {
      // long sections may continue in the next column; short ones stay together
      song.style.setProperty("--cp-col-width", best.w + "px");
      for (const sec of song.querySelectorAll(".cp-section")) sec.toggleClass("cp-split", sec.getBoundingClientRect().height > 0.4 * avail);
    }
    song.removeClass("cp-measure-height");
    song.style.removeProperty("--cp-col-width");
    if (!best || best.c < 2) return; // one column is as good: normal vertical layout
    const chosen = best;

    const apply = (n: number, paged: boolean) => {
      this.flattenColumns();
      const colW = Math.floor((W - (n - 1) * GAP) / n);
      song.addClass("cp-columns");
      song.toggleClass("cp-paged", paged);
      song.style.setProperty("--cp-col-width", colW + "px");
      song.style.setProperty("--cp-cols", String(n));
      this.paged = paged;
      sc.toggleClass("cp-scroll-paged", paged);
      if (paged) {
        this.colStep = colW + GAP;
        this.nCols = n;
        this.pageStep = n * this.colStep;
        song.style.setProperty("--cp-page-width", n * colW + (n - 1) * GAP + "px");
        song.style.setProperty("--cp-col-height", H + "px");
      }
      this.buildColumns(n, paged ? H : null);
    };
    const pageIt = () => {
      apply(chosen.c, true);
      // a marker lets the last page scroll to a column boundary too
      this.totalColumns = Math.max(this.nCols, this.colLayout?.row.childElementCount ?? 0);
      this.maxColumn = this.totalColumns - this.nCols;
      this.endMark = sc.createDiv("cp-endmark");
      this.endMark.style.left = this.maxColumn * this.colStep + sc.clientWidth - 1 + "px";
      this.goToColumn(keepCol, true);
    };
    if (chosen.screens > 1) return pageIt();
    // fits on one screen by estimate; if the real layout still overflows, add a column, else page
    for (let n = best.c; n <= maxCols; n++) {
      apply(n, false);
      if (sc.scrollHeight <= sc.clientHeight + 1) return;
    }
    pageIt();
  }

  /**
   * Distribute the song over column elements: the title block (title, subtitle, meta at the top)
   * stays above, spanning all columns; everything else goes into `.cp-col`s of --cp-col-width in a
   * `.cp-cols` row. Sections stay whole, except `.cp-split` ones, which may continue in the next
   * column (in a copy of the section element, `.cp-cont`) between lines but not right after the label.
   * `fill`: the song's content height; each column is filled up to it (paged). null: the columns
   * are balanced, as short as possible with at most `n` of them.
   */
  buildColumns(n: number, fill: number | null): void {
    const song = this.songEl;
    const blocks = [...song.children];
    let head = 0;
    while (head < blocks.length && blocks[head].matches(".cp-title, .cp-subtitle, .cp-meta")) head++;
    const row = song.createDiv("cp-cols");
    const first = row.createDiv("cp-col");
    first.append(...blocks.slice(head));
    const layout: ColumnLayout = { row, blocks, pieces: [] };
    this.colLayout = layout;
    // measured in one column of the final width, so the lines wrap as they will
    const chunks = measureChunks(first);
    if (!chunks.length) return;
    let height: number;
    if (fill !== null) {
      height = fill - (row.getBoundingClientRect().top - song.getBoundingClientRect().top - PAD_Y);
    } else {
      // balance: the smallest height at which everything fits into n columns
      let lo = Math.max(...chunks.map((c) => c.bottom - c.top));
      let hi = Math.max(lo, Math.max(...chunks.map((c) => c.bottom)) - chunks[0].top);
      if (columnStarts(chunks, lo).length <= n) hi = lo;
      while (hi - lo > 0.5) {
        const mid = (lo + hi) / 2;
        if (columnStarts(chunks, mid).length <= n) hi = mid;
        else lo = mid;
      }
      height = hi;
    }
    const starts = new Set(columnStarts(chunks, height));
    let col = first;
    let sec: Element | null = null; // the split section of the last item …
    let piece: Element | null = null; // … and its part in the current column
    chunks.forEach((chunk, i) => {
      if (i > 0 && starts.has(i)) col = row.createDiv("cp-col");
      for (const it of chunk.items) {
        if (!it.sec) { col.append(it.el); continue; }
        if (it.sec !== sec) { sec = piece = it.sec; col.append(sec); continue; } // its first part: the section itself
        if (piece?.parentElement !== col) {
          const cont = col.createDiv();
          cont.className = it.sec.className;
          cont.addClass("cp-cont");
          layout.pieces.push([it.sec, cont]);
          piece = cont;
        }
        if (piece !== it.sec) piece.append(it.el);
      }
    });
  }

  /**
   * Fullscreen reading view, when the song needs less than the screen: centre it, at the text size
   * the user chose. The song only moves, after the layout is done, so no line wraps differently and
   * none goes to another column:
   *  - columns slide left to close the room after their widest line (each column as a whole)
   *  - the song as a whole goes to the middle of the screen.
   * Measured on what is drawn (INK), not on the boxes, which are wider than the text.
   */
  centerOnScreen(): void {
    const song = this.songEl, sc = this.scrollEl;
    if (!this.fullscreen || this.mode !== "view" || this.paged || !sc.clientWidth) return;
    const inkRect = (root: Element): DOMRect | null => {
      let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
      const range = song.doc.createRange();
      for (const el of root.querySelectorAll(INK)) {
        range.selectNodeContents(el); // the text, not the (block) element's full width
        const rc = range.getBoundingClientRect();
        if (!rc.width && !rc.height) continue;
        l = Math.min(l, rc.left); t = Math.min(t, rc.top); r = Math.max(r, rc.right); b = Math.max(b, rc.bottom);
      }
      for (const el of root.querySelectorAll(".cp-chorus")) l = Math.min(l, el.getBoundingClientRect().left); // its rule
      return r > l ? new DOMRect(l, t, r - l, b - t) : null;
    };
    sc.addClass("cp-scroll-fit"); // first: a scrollbar that goes away moves the middle
    const cols = this.colLayout ? [...this.colLayout.row.querySelectorAll<HTMLElement>(":scope > .cp-col")] : [];
    if (cols.length > 1) {
      // every column as wide as the widest text in any of them
      const lefts = cols.map((c) => c.getBoundingClientRect().left + parseFloat(getComputedStyle(c).paddingLeft));
      const widest = Math.max(...cols.map((c, i) => (inkRect(c)?.right ?? lefts[i]) - lefts[i]));
      const slack = Math.max(0, Math.floor(cols[0].getBoundingClientRect().width - widest));
      cols.forEach((c, i) => { if (i) c.style.transform = `translateX(${-i * slack}px)`; });
    }
    const ink = inkRect(song);
    const W = sc.clientWidth - 2 * PAD_X, H = sc.clientHeight - 2 * PAD_Y;
    if (!ink || ink.width > W + 1 || ink.height > H + 1) { this.unfit(); return; } // doesn't fit: normal layout
    // from where the ink is in the scroller's content to the middle; whole pixels keep the text sharp
    const box = sc.getBoundingClientRect();
    const x = Math.round((sc.clientWidth - ink.width) / 2 - (ink.left - box.left - sc.clientLeft + sc.scrollLeft));
    const y = Math.round((sc.clientHeight - ink.height) / 2 - (ink.top - box.top - sc.clientTop + sc.scrollTop));
    sc.scrollTo(0, 0);
    song.style.transform = `translate(${x}px, ${y}px)`;
    this.fitted = true;
  }

  unfit(): void {
    this.fitted = false;
    this.songEl.style.removeProperty("transform");
    this.scrollEl.removeClass("cp-scroll-fit");
    for (const c of this.songEl.querySelectorAll<HTMLElement>(".cp-col")) c.style.removeProperty("transform");
  }

  /** Undo buildColumns: the song's blocks back in one flow, as rendered. */
  flattenColumns(): void {
    const c = this.colLayout;
    this.colLayout = null;
    if (!c || c.row.parentElement !== this.songEl) return; // rendered anew since
    for (const [sec, cont] of c.pieces) sec.append(...Array.from(cont.childNodes));
    this.songEl.replaceChildren(...c.blocks);
  }

  // ------------------------------------------------------------- paging
  // Paged columns scroll sideways in whole columns: a swipe turns a page (all visible columns)
  // and snaps, a tap turns one column (left third: back, elsewhere: forward), the mouse wheel
  // turns one column per notch. The scroller itself has overflow hidden; everything goes through here.

  setupPaging(): void {
    const sc = this.scrollEl;
    this.registerDomEvent(sc, "pointerdown", (e) => this.swipeStart(e));
    this.registerDomEvent(sc, "pointermove", (e) => this.swipeMove(e));
    this.registerDomEvent(sc, "pointerup", (e) => this.swipeEnd(e, false));
    this.registerDomEvent(sc, "pointercancel", (e) => this.swipeEnd(e, true));
    // keep Obsidian's mobile sidebar swipe out of page swipes (except from the screen edges)
    const guard = (e: TouchEvent) => {
      const x = e.touches[0]?.clientX ?? 0;
      if (this.paged && x > 30 && x < window.innerWidth - 30) e.stopPropagation();
    };
    this.registerDomEvent(sc, "touchstart", guard, { passive: true });
    this.registerDomEvent(sc, "touchmove", guard, { passive: true });
    this.registerDomEvent(sc, "wheel", (e) => {
      if (!this.paged || e.ctrlKey) return;
      e.preventDefault();
      const now = performance.now();
      if (now < this.wheelLock) return;
      const d = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * (e.deltaMode ? 40 : 1);
      this.wheelAcc = (now - this.wheelT > 400 ? 0 : this.wheelAcc) + d;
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
      this.snapTimer = window.setTimeout(() => { if (this.paged && !this.anim && !this.swipe?.moving) this.goToColumn(this.currentColumn()); }, 150);
    });
  }

  swipeStart(e: PointerEvent): void {
    if (!this.paged || !e.isPrimary || e.button > 0) return;
    const t = targetEl(e);
    if (t?.closest(".cp-pop, .cp-selbar")) return;
    if (this.mode === "edit" && t?.closest(".cp-chord")) return; // chord drag
    this.stopAnim();
    this.swipe = { id: e.pointerId, x: e.clientX, y: e.clientY, left: this.scrollEl.scrollLeft, touch: e.pointerType !== "mouse", moving: false, samples: [[e.timeStamp, e.clientX]] };
  }

  swipeMove(e: PointerEvent): void {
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

  swipeEnd(e: PointerEvent, cancelled: boolean): void {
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

  currentColumn(): number {
    return Math.round(this.scrollEl.scrollLeft / this.colStep);
  }

  turnColumn(dir: number): void {
    this.goToColumn(this.currentColumn() + dir);
  }

  goToColumn(i: number, instant = false): void {
    const target = Math.max(0, Math.min(this.maxColumn, i)) * this.colStep;
    if (instant) { this.stopAnim(); this.scrollEl.scrollLeft = target; return; }
    this.animateTo(target);
  }

  animateTo(x: number): void {
    const sc = this.scrollEl;
    this.stopAnim();
    const from = sc.scrollLeft, d = x - from;
    if (Math.abs(d) < 1) { sc.scrollLeft = x; this.updatePager(); return; }
    const dur = Math.min(380, 160 + Math.abs(d) * 0.25), t0 = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / dur);
      sc.scrollLeft = from + d * (1 - Math.pow(1 - p, 3));
      this.anim = p < 1 ? window.requestAnimationFrame(step) : null;
      if (!this.anim) this.updatePager();
    };
    this.anim = window.requestAnimationFrame(step);
  }

  stopAnim(): void {
    if (this.anim) window.cancelAnimationFrame(this.anim);
    this.anim = null;
  }

  updatePager(): void {
    if (!this.pagerEl) return;
    const pages = this.paged ? Math.ceil(this.totalColumns / this.nCols) : 1;
    this.pagerEl.toggle(pages > 1);
    this.fsPagerLabel?.toggle(pages > 1);
    if (pages <= 1) return;
    const first = this.currentColumn();
    const label = `${first >= this.maxColumn ? pages : Math.min(pages, Math.floor(first / this.nCols) + 1)}/${pages}`;
    this.fsPagerLabel?.setText(label);
    this.pagerLabel?.setText(`${first >= this.maxColumn ? pages : Math.min(pages, Math.floor(first / this.nCols) + 1)}/${pages}`);
  }

  /** Turn one page (paged columns) or scroll one screen. */
  page(dir: number): void {
    const sc = this.scrollEl;
    if (this.paged) this.goToColumn(this.currentColumn() + dir * this.nCols);
    else if (!this.fitted) sc.scrollBy({ top: dir * (sc.clientHeight - 40), behavior: "smooth" });
  }

  /** A chord name of the file as the song shows it. */
  chordLabel(name: string): string { return this.plugin.settings.german ? th.germanChord(name) : name; }

  chordNames(): string[] {
    return this.doc.lines.filter((l) => l.type === "lyric").flatMap((l) => l.chords.map((c) => c.name));
  }

  /** {key, declared}: from {key: …} or guessed from the chords. */
  currentKey(): { key: th.Key | null; declared: boolean } {
    const d = this.doc.lines.find((l): l is cp.DirectiveLine => l.type === "directive" && l.name === "key");
    const k = d && th.parseKey(d.value ?? "");
    if (k) return { key: k, declared: true };
    return { key: th.detectKey(this.chordNames()), declared: false };
  }

  viewOffset(): number { return (this.file && this.plugin.settings.viewTranspose[this.file.path]) || 0; }

  viewTransposer(): ((name: string) => string) | null {
    const off = this.viewOffset();
    const { key } = this.currentKey();
    if (!off || !key) return null;
    return th.transposer(key, th.shiftKey(key, off));
  }

  /** Chords as numbers in the key the song is written in: they are the same in every key it is played in. */
  viewNumbers(): ((name: string) => th.NumberPart[] | null) | null {
    if (!this.plugin.settings.numbers) return null;
    const { key } = this.currentKey();
    return key && th.chordNumbers(key);
  }

  async setViewOffset(semis: number): Promise<void> {
    if (!this.file) return;
    const v = ((semis % 12) + 18) % 12 - 6; // keep within −6…+5
    if (v) this.plugin.settings.viewTranspose[this.file.path] = v;
    else delete this.plugin.settings.viewTranspose[this.file.path];
    await this.plugin.saveSettings();
    this.refresh();
  }

  renderToolbar(): void {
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
    const pcOf = (value: string) => { const k = th.parseKey(value); return k ? th.pc(k.tonic) : NaN; };

    const keyGroup = bar.createDiv("cp-group");
    if (view || !key) {
      keyGroup.createSpan({ cls: "cp-label", text: shown ? keyLabel(shown, g) : ui.view.noChords });
      if (key && off) keyGroup.createSpan({ cls: "cp-muted", text: ui.view.writtenIn(keyLabel(key, g)) });
      else if (key && !declared) keyGroup.createSpan({ cls: "cp-muted", text: ui.view.keyGuessed });
      // in minor keys the numbers don't start at the tonic
      if (shown?.minor && s.numbers) keyGroup.createSpan({ cls: "cp-muted", text: ui.view.numberOne(th.prettyNote(th.majorTonic(shown), g)) });
    } else {
      keyGroup.createSpan({ cls: "cp-label", text: ui.view.key });
      const sel = keyGroup.createEl("select", { cls: "dropdown" });
      keyOptions(sel, key, g);
      sel.onchange = () => { const k = th.parseKey(sel.value); if (k) this.change((doc) => setKeyDirective(doc, k)); };
      if (!declared) {
        const b = keyGroup.createEl("button", { cls: "cp-link", text: ui.view.saveGuessedKey });
        b.title = ui.view.saveGuessedKeyTip;
        b.onclick = () => this.change((doc) => setKeyDirective(doc, key));
      }
    }
    if (shown) keyGroup.append(signatureEl(shown, s.clef, g, () => {
      s.clef = s.clef === "bass" ? "treble" : "bass";
      void this.plugin.saveSettings();
      this.renderToolbar();
    }));

    if (key && shown) {
      const tr = bar.createDiv("cp-group");
      const down = tr.createEl("button", { text: "−½" });
      down.title = view ? ui.view.lowerView : ui.view.lowerFile;
      tr.createSpan({ cls: "cp-label", text: view ? ui.view.playIn : ui.view.transpose });
      const sel = tr.createEl("select", { cls: "dropdown" });
      for (const k of th.commonKeys(key.minor)) {
        const name = keyLabel(k, g);
        sel.createEl("option", { value: th.keyValue(k), text: view && th.pc(k.tonic) === th.pc(key.tonic) ? ui.view.originalKey(name) : name });
      }
      sel.value = [...sel.options].find((o) => pcOf(o.value) === th.pc(shown.tonic))?.value ?? "";
      const up = tr.createEl("button", { text: "+½" });
      up.title = view ? ui.view.higherView : ui.view.higherFile;
      if (view) {
        down.onclick = () => { void this.setViewOffset(off - 1); };
        up.onclick = () => { void this.setViewOffset(off + 1); };
        sel.onchange = () => { void this.setViewOffset(pcOf(sel.value) - th.pc(key.tonic)); };
        if (off) {
          const reset = tr.createEl("button", { text: ui.view.original });
          reset.onclick = () => { void this.setViewOffset(0); };
        }
      } else {
        down.onclick = () => this.transposeFile(th.shiftKey(key, -1));
        up.onclick = () => this.transposeFile(th.shiftKey(key, 1));
        sel.onchange = () => this.transposeFile(th.parseKey(sel.value));
      }
    }

    const opts = bar.createDiv("cp-group");
    toggle(opts, ui.view.tones, s.tones, ui.view.tonesTip, (v) => { s.tones = v; void this.plugin.saveSettings(); this.plugin.refreshViews(); });
    toggle(opts, ui.view.columns, s.columns, ui.view.columnsTip, (v) => { s.columns = v; void this.plugin.saveSettings(); this.plugin.refreshViews(); });
    toggle(opts, ui.view.german, s.german, ui.view.germanTip, (v) => { s.german = v; void this.plugin.saveSettings(); this.plugin.refreshViews(); });
    if (view) toggle(opts, ui.view.numbers, s.numbers, ui.view.numbersTip, (v) => { s.numbers = v; void this.plugin.saveSettings(); this.plugin.refreshViews(); });

    const right = bar.createDiv("cp-group cp-right");
    this.pagerEl = right.createDiv("cp-pager");
    iconButton(this.pagerEl, "chevron-left", ui.view.previousPage, () => this.page(-1));
    this.pagerLabel = this.pagerEl.createSpan("cp-muted");
    iconButton(this.pagerEl, "chevron-right", ui.view.nextPage, () => this.page(1));
    this.pagerEl.hide();
    const tools = (parent: HTMLElement) => {
      if (view) {
        iconButton(parent, "zoom-out", ui.view.smallerText, () => { void this.fontSize(-1); });
        const pct = Math.round((s.viewFontSize / DEFAULT_SETTINGS.viewFontSize) * 100);
        const reset = parent.createEl("button", { cls: "clickable-icon cp-zoom-reset", text: `${pct}%`, attr: { "aria-label": ui.view.resetTextSize, type: "button" } });
        reset.disabled = s.viewFontSize === DEFAULT_SETTINGS.viewFontSize;
        reset.onclick = () => { void this.resetFontSize(); };
        iconButton(parent, "zoom-in", ui.view.largerText, () => { void this.fontSize(1); });
      } else {
        iconButton(parent, "undo-2", ui.view.undo, () => this.undo()).disabled = !this.undoStack.length;
        iconButton(parent, "redo-2", ui.view.redo, () => this.redo()).disabled = !this.redoStack.length;
      }
    };
    tools(right);
    iconButton(right, "maximize", ui.view.fullscreen, () => { void this.setFullscreen(true); });

    const fs = this.fsBarEl;
    fs.empty();
    this.fsPagerLabel = fs.createSpan("cp-muted cp-fs-page");
    tools(fs);
    iconButton(fs, "minimize", ui.view.exitFullscreen, () => { void this.setFullscreen(false); });
    this.registerDomEvent(fs, "pointerdown", (e) => e.stopPropagation());
  }

  /** Fullscreen: real fullscreen where the platform allows it, and in any case the view covers the whole app window. */
  async setFullscreen(on: boolean): Promise<void> {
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

  async resetFontSize(): Promise<void> {
    this.plugin.settings.viewFontSize = DEFAULT_SETTINGS.viewFontSize;
    await this.plugin.saveSettings();
    this.plugin.refreshViews();
  }

  async fontSize(d: number): Promise<void> {
    const s = this.plugin.settings;
    s.viewFontSize = Math.max(12, Math.min(40, s.viewFontSize + d * 2));
    await this.plugin.saveSettings();
    this.refresh();
  }

  // ---------------------------------------------------- changes & undo

  change(fn: (doc: cp.SongDoc) => void): void {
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

  restore(text: string): void {
    this.doc = cp.parse(text);
    this.data = text;
    this.sel = null;
    this.closePop();
    this.requestSave();
    this.refresh();
  }
  undo(): void { const prev = this.undoStack.pop(); if (prev !== undefined) { this.redoStack.push(cp.serialize(this.doc)); this.restore(prev); } }
  redo(): void { const next = this.redoStack.pop(); if (next !== undefined) { this.undoStack.push(cp.serialize(this.doc)); this.restore(next); } }

  transposeFile(target: th.Key | null): void {
    const { key, declared } = this.currentKey();
    if (!key || !target || (th.pc(key.tonic) === th.pc(target.tonic) && key.minor === target.minor)) return;
    const tr = th.transposer(key, target);
    this.change((doc) => {
      for (const l of doc.lines) if (l.type === "lyric") for (const c of l.chords) c.name = tr(c.name);
      if (declared) setKeyDirective(doc, target);
    });
    new Notice(ui.view.transposedTo(keyLabel(target, this.plugin.settings.german)));
  }

  // --------------------------------------------------------- selection

  /** Lyric line `li`, or null if that isn't one. */
  line(li: number): cp.LyricLine | null {
    const l = this.doc.lines[li];
    return l?.type === "lyric" ? l : null;
  }

  select(li: number | null, ci = 0): void {
    this.sel = li == null ? null : { li, ci };
    this.refresh();
    this.selectedEl()?.scrollIntoView({ block: "nearest", inline: "nearest" });
    this.positionFloating();
  }

  selectedEl(): HTMLElement | null {
    return this.sel ? this.songEl.querySelector<HTMLElement>(`.cp-chord[data-li="${this.sel.li}"][data-ci="${this.sel.ci}"]`) : null;
  }

  moveSelected(toLi: number, pos: number): void {
    if (!this.sel) return;
    const { li, ci } = this.sel;
    const from = this.line(li), to = this.line(toLi);
    if (!from || !to) return;
    let idx = 0;
    this.change(() => { idx = cp.moveChord(from, ci, to, pos); });
    this.select(toLi, idx);
  }

  nudge(kind: "char" | "word" | "line", dir: number): void {
    if (!this.sel) return;
    const line = this.line(this.sel.li);
    const chord = line?.chords[this.sel.ci];
    if (!line || !chord) return;
    const pos = Math.min(chord.pos, line.text.length);
    if (kind === "line") {
      const lines = this.doc.lines;
      for (let i = this.sel.li + dir; i >= 0 && i < lines.length; i += dir) {
        const l = lines[i];
        if (l.type === "lyric") return this.moveSelected(i, Math.min(pos, l.text.length));
      }
      return;
    }
    const np = kind === "word" ? cp.wordJump(line.text, pos, dir) : pos + dir;
    if (np >= 0 && np <= line.text.length && np !== pos) this.moveSelected(this.sel.li, np);
  }

  removeSelected(): void {
    if (!this.sel) return;
    const { li, ci } = this.sel;
    const line = this.line(li);
    if (!line) return;
    this.change(() => { cp.removeChord(line, ci); });
    const n = line.chords.length;
    n ? this.select(li, Math.min(ci, n - 1)) : this.select(null);
  }

  allChordRefs(): ChordRef[] {
    const out: ChordRef[] = [];
    this.doc.lines.forEach((l, li) => { if (l.type === "lyric") l.chords.forEach((_, ci) => out.push({ li, ci })); });
    return out;
  }

  // ---------------------------------------------------------- floating UI

  buildSelBar(): void {
    const b = this.selBarEl;
    this.selLabel = b.createSpan("cp-selbar-label");
    const btn = (icon: string, label: string, fn: () => void) => iconButton(b, icon, label, (e) => { e.preventDefault(); fn(); this.contentEl.focus({ preventScroll: true }); });
    btn("chevrons-left", ui.chord.previousWord, () => this.nudge("word", -1));
    btn("chevron-left", ui.chord.left, () => this.nudge("char", -1));
    btn("chevron-right", ui.chord.right, () => this.nudge("char", 1));
    btn("chevrons-right", ui.chord.nextWord, () => this.nudge("word", 1));
    btn("arrow-up", ui.chord.lineAbove, () => this.nudge("line", -1));
    btn("arrow-down", ui.chord.lineBelow, () => this.nudge("line", 1));
    btn("pencil", ui.chord.changeChord, () => { if (this.sel) this.openPop({ mode: "edit", ...this.sel }); });
    btn("trash-2", ui.chord.removeChord, () => this.removeSelected());
    this.registerDomEvent(b, "pointerdown", (e) => e.stopPropagation());
  }

  buildPop(): void {
    const p = this.popEl;
    const form = p.createEl("form", { cls: "cp-pop-form" });
    this.popInput = form.createEl("input", { type: "text", attr: { autocomplete: "off", autocapitalize: "off", spellcheck: "false", placeholder: ui.chord.placeholder } });
    this.popOk = form.createEl("button", { cls: "mod-cta", text: ui.chord.add, attr: { type: "submit" } });
    this.popDel = form.createEl("button", { cls: "mod-warning", text: ui.chord.remove, attr: { type: "button" } });
    this.popGermanRow = p.createEl("label", { cls: "cp-pop-german" });
    this.popGerman = this.popGermanRow.createEl("input", { type: "checkbox" });
    this.popGermanRow.appendText(" " + ui.chord.germanNames);
    this.popPalette = p.createDiv("cp-pop-palette");
    form.addEventListener("submit", (e) => { e.preventDefault(); this.applyPop(this.popChord()); });
    this.popDel.onclick = () => { const pp = this.pop; this.closePop(); if (pp?.mode === "edit") { this.sel = { li: pp.li, ci: pp.ci }; this.removeSelected(); } };
    this.popGerman.onchange = () => {
      const german = this.popGerman.checked;
      this.plugin.settings.germanInput = german;
      void this.plugin.saveSettings();
      if (this.popInput.value === this.popFill.text) this.fillPop(this.popFill.name, german);
      else this.popFill.german = german; // typed already: the text stays, and is read the new way
    };
    this.popInput.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); this.closePop(); this.contentEl.focus(); } });
  }

  // close the chord popover on a click elsewhere; listens on the view's own window document
  // (main or pop-out) only while the popover is open
  outsidePointer = (e: PointerEvent): void => {
    const t = isNode(e.target) ? e.target : null;
    if (this.pop && !this.popEl.contains(t) && !this.songEl.contains(t)) this.closePop();
  };

  unlistenOutside(): void {
    this.outsideDoc?.removeEventListener("pointerdown", this.outsidePointer, true);
    this.outsideDoc = null;
  }

  openPop(p: PopState): void {
    this.pop = p;
    this.unlistenOutside();
    this.outsideDoc = this.contentEl.doc;
    this.outsideDoc.addEventListener("pointerdown", this.outsidePointer, true);
    const edit = p.mode === "edit";
    const s = this.plugin.settings;
    this.fillPop(p.mode === "edit" ? this.line(p.li)?.chords[p.ci]?.name ?? "" : this.plugin.lastChord, s.german || s.germanInput);
    this.popOk.setText(edit ? ui.chord.change : ui.chord.add);
    this.popDel.toggle(edit);
    this.popGerman.checked = s.germanInput;
    this.popGermanRow.toggle(!s.german); // the song shows German names: the popover always reads them too
    this.popPalette.empty();
    for (const name of cp.chordPalette(this.doc).slice(0, 24)) {
      const b = this.popPalette.createEl("button", { text: this.chordLabel(name), attr: { type: "button" } });
      b.onclick = () => this.applyPop(name);
    }
    this.popEl.show();
    this.positionFloating();
    this.popInput.focus();
    this.popInput.select();
  }

  closePop(): void {
    this.pop = null;
    this.unlistenOutside();
    this.popEl?.hide();
    this.songEl?.querySelectorAll(".cp-ch.is-target").forEach((e) => e.removeClass("is-target"));
  }

  /** Fill the popover's field with chord `name`, in English or German names. */
  fillPop(name: string, german: boolean): void {
    this.popFill = { name, text: german ? th.germanChord(name) : name, german };
    this.popInput.value = this.popFill.text;
  }

  /** The chord in the popover's field, as written in the file. */
  popChord(): string {
    const { name, text, german } = this.popFill;
    const typed = this.popInput.value.trim();
    if (typed === text.trim()) return name; // unchanged
    const chord = typed.replace(/^\[|\]$/g, "");
    return german ? cp.germanToEnglish(chord) : chord;
  }

  /** Change or add the popover's chord; `name` as written in the file. */
  applyPop(name: string): void {
    const p = this.pop;
    if (!p) return;
    this.closePop();
    if (!name) { if (p.mode === "edit") { this.sel = { li: p.li, ci: p.ci }; this.removeSelected(); } return; }
    this.plugin.lastChord = name;
    const line = this.line(p.li);
    if (!line) return;
    if (p.mode === "edit") {
      this.change(() => { const c = line.chords[p.ci]; if (c) c.name = name; });
      this.select(p.li, p.ci);
    } else {
      let idx = 0;
      this.change(() => { idx = cp.insertChord(line, p.pos, name); });
      this.select(p.li, idx);
    }
    this.contentEl.focus({ preventScroll: true });
  }

  /** Place the chord popover and the selection toolbar next to their targets. */
  positionFloating(): void {
    if (!this.scrollEl) return;
    const base = this.scrollEl.getBoundingClientRect();
    const place = (elm: HTMLElement, r: DOMRect, below: boolean) => {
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
      if (!a) { this.closePop(); return; }
      if (this.pop.mode === "add") a.addClass("is-target");
      place(this.popEl, a.getBoundingClientRect(), true);
    }
    const sel = this.mode === "edit" && !this.drag?.moving ? this.selectedEl() : null;
    this.selBarEl.toggle(!!sel);
    if (sel && this.sel) this.selLabel.setText(this.chordLabel(this.line(this.sel.li)?.chords[this.sel.ci]?.name ?? ""));
  }

  // -------------------------------------------------------- pointer / drag

  hitTest(x: number, y: number): Hit | null {
    let lineEl = this.contentEl.doc.elementFromPoint(x, y)?.closest<HTMLElement>(".cp-line");
    if (lineEl && !this.songEl.contains(lineEl)) lineEl = null;
    if (!lineEl) {
      let best: { l: HTMLElement; d: number } | null = null;
      for (const l of this.songEl.querySelectorAll<HTMLElement>(".cp-line")) {
        const r = l.getBoundingClientRect();
        const d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
        if (d < 14 && (!best || d < best.d)) best = { l, d };
      }
      lineEl = best?.l;
    }
    if (!lineEl) return null;
    let best: { c: HTMLElement; score: number } | null = null;
    for (const c of lineEl.querySelectorAll<HTMLElement>(".cp-ch")) {
      const r = c.getBoundingClientRect();
      const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
      const dy = y < r.top ? (r.top - y) * 0.5 : y > r.bottom ? (y - r.bottom) * 1.5 : 0;
      const score = dy * 3 + dx;
      if (!best || score < best.score) best = { c, score };
    }
    return best ? { li: Number(lineEl.dataset.li), pos: Number(best.c.dataset.pos), el: best.c } : null;
  }

  onPointerDown(e: PointerEvent): void {
    if (this.mode !== "edit" || e.button !== 0) return;
    const t = targetEl(e);
    const chordEl = t?.closest<HTMLElement>(".cp-chord");
    if (chordEl) {
      e.preventDefault(); // no text selection / native drag …
      this.contentEl.focus({ preventScroll: true }); // … but keep keyboard focus in the view
      this.drag = { add: false, li: Number(chordEl.dataset.li), ci: Number(chordEl.dataset.ci), x: e.clientX, y: e.clientY, el: chordEl, moving: false, target: null };
      chordEl.setPointerCapture(e.pointerId);
      return;
    }
    if (t?.closest(".cp-line")) this.drag = { add: true, x: e.clientX, y: e.clientY, moving: false };
  }

  onPointerMove(e: PointerEvent): void {
    const d = this.drag;
    if (!d || d.add) return;
    if (!d.moving && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
    if (!d.moving) {
      d.moving = true;
      this.closePop();
      this.selBarEl.hide();
      d.el.addClass("is-dragging");
      d.ghost = this.contentEl.doc.body.createDiv({ cls: "cp-ghost", text: this.chordLabel(this.line(d.li)?.chords[d.ci]?.name ?? "") });
    }
    if (d.ghost) {
      d.ghost.style.left = e.clientX + "px";
      d.ghost.style.top = e.clientY + "px";
    }
    this.songEl.querySelectorAll(".cp-ch.is-drop").forEach((c) => c.removeClass("is-drop"));
    d.target = this.hitTest(e.clientX, e.clientY);
    d.target?.el.addClass("is-drop");
    const r = this.scrollEl.getBoundingClientRect();
    if (e.clientY < r.top + 30) this.scrollEl.scrollTop -= 12;
    else if (e.clientY > r.bottom - 30) this.scrollEl.scrollTop += 12;
    if (this.paged && !this.anim && e.clientX > r.right - 30) this.turnColumn(1);
    else if (this.paged && !this.anim && e.clientX < r.left + 30) this.turnColumn(-1);
  }

  onPointerUp(e: PointerEvent): void {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (!d.add) d.ghost?.remove();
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

  cancelDrag(): void {
    if (this.drag && !this.drag.add) this.drag.ghost?.remove();
    this.drag = null;
    this.refresh();
  }

  // ------------------------------------------------------------- keyboard

  onKey(e: KeyboardEvent): void {
    const t = targetEl(e);
    if (e.key === "Escape" && this.fullscreen && !this.pop && !(this.mode === "edit" && this.sel)) {
      e.preventDefault();
      void this.setFullscreen(false);
      return;
    }
    if (["PageDown", "PageUp", " "].includes(e.key) && this.mode === "view" && !t?.matches("input, select, textarea")) {
      e.preventDefault();
      this.page(e.key === "PageUp" || (e.key === " " && e.shiftKey) ? -1 : 1);
      return;
    }
    if (["ArrowLeft", "ArrowRight"].includes(e.key) && this.mode === "view" && this.paged && !t?.matches("input, select, textarea")) {
      e.preventDefault();
      this.turnColumn(e.key === "ArrowLeft" ? -1 : 1);
      return;
    }
    if (this.mode !== "edit") return;
    if (t && (t.closest(".cp-pop, .cp-toolbar") || t.matches("input, textarea, select"))) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? this.redo() : this.undo(); return; }
    if (mod && e.key.toLowerCase() === "y") { e.preventDefault(); this.redo(); return; }
    if (mod || e.altKey) return;
    if (e.key === "Tab") {
      const refs = this.allChordRefs();
      if (!refs.length) return;
      e.preventDefault();
      const sel = this.sel;
      let i = sel ? refs.findIndex((r) => r.li === sel.li && r.ci === sel.ci) : -1;
      i = (i + (e.shiftKey ? -1 : 1) + refs.length) % refs.length;
      this.select(refs[i].li, refs[i].ci);
      return;
    }
    const sel = this.sel;
    if (!sel) return;
    const keys: Partial<Record<string, () => void>> = {
      ArrowLeft: () => this.nudge(e.shiftKey ? "word" : "char", -1),
      ArrowRight: () => this.nudge(e.shiftKey ? "word" : "char", 1),
      ArrowUp: () => this.nudge("line", -1),
      ArrowDown: () => this.nudge("line", 1),
      Delete: () => this.removeSelected(),
      Backspace: () => this.removeSelected(),
      Enter: () => this.openPop({ mode: "edit", ...sel }),
      F2: () => this.openPop({ mode: "edit", ...sel }),
      Escape: () => this.select(null),
    };
    const action = keys[e.key];
    if (action) { e.preventDefault(); e.stopPropagation(); action(); }
  }
}

// ------------------------------------------------------------- helpers

export function setKeyDirective(doc: cp.SongDoc, key: th.Key): void {
  const value = th.keyValue(key);
  const line: cp.DirectiveLine = { type: "directive", name: "key", value, raw: `{key: ${value}}` };
  const li = doc.lines.findIndex((l) => l.type === "directive" && l.name === "key");
  if (li >= 0) doc.lines[li] = line;
  else {
    const ti = doc.lines.findIndex((l) => l.type === "directive" && l.name === "title");
    doc.lines.splice(ti >= 0 ? ti + 1 : 0, 0, line);
  }
}

/** Name of a key in the plugin's language; with German note names always as "Fis-Dur", "fis-Moll". */
const keyLabel = (key: th.Key, german: boolean): string => th.keyName(key, german, ui.key);

function keyOptions(select: HTMLSelectElement, current: th.Key, german: boolean): void {
  for (const minor of current.minor ? [true, false] : [false, true]) {
    const grp = select.createEl("optgroup", { attr: { label: minor ? ui.key.minorKeys : ui.key.majorKeys } });
    for (const k of th.commonKeys(minor)) grp.createEl("option", { text: keyLabel(k, german), value: th.keyValue(k) });
  }
  const v = th.keyValue(current);
  if (![...select.options].some((o) => o.value === v)) select.prepend(createEl("option", { text: keyLabel(current, german), value: v }));
  select.value = v;
}

function toggle(parent: HTMLElement, label: string, value: boolean, title: string, onChange: (checked: boolean) => void): HTMLElement {
  const l = parent.createEl("label", { cls: "cp-toggle", attr: { title } });
  const cb = l.createEl("input", { type: "checkbox" });
  cb.checked = value;
  cb.onchange = () => onChange(cb.checked);
  l.appendText(" " + label);
  return l;
}

function iconButton(parent: HTMLElement, icon: string, label: string, onClick: (e: MouseEvent) => void): HTMLButtonElement {
  const b = parent.createEl("button", { cls: "clickable-icon cp-icon-btn", attr: { "aria-label": label, type: "button" } });
  setIcon(b, icon);
  b.onclick = onClick;
  return b;
}

// accidental positions in half-steps above the bottom staff line (treble clef)
const SHARP_POS = [8, 5, 9, 6, 3, 7, 4];
const FLAT_POS = [4, 7, 3, 6, 2, 5, 1];

/** Key signature: small staff + ♯♯♯ + note names. Click switches treble / bass clef. */
function signatureEl(key: th.Key, clef: Clef, german: boolean, onClick: () => void): HTMLElement {
  const sig = th.keySignature(key);
  const wrap = createSpan({ cls: "cp-sig" });
  wrap.title = ui.key.signature(keyLabel(key, german), sig.count, sig.type, clef === "bass" ? "treble" : "bass");
  wrap.onclick = onClick;
  const gap = 6, top = 7, w = 30 + Math.max(sig.count, 1) * 10, h = top * 2 + gap * 4;
  const svg = createSvg("svg", { attr: { width: w, height: h } });
  for (let i = 0; i < 5; i++) svg.createSvg("line", { attr: { x1: 0, x2: w, y1: top + i * gap, y2: top + i * gap } });
  const c = svg.createSvg("text", { cls: "cp-clef", attr: { x: 1, y: h - 1 } });
  c.textContent = ui.key[clef];
  const shift = clef === "bass" ? -2 : 0;
  const pos = sig.type === "#" ? SHARP_POS : FLAT_POS;
  for (let i = 0; i < sig.count; i++) {
    const y = top + gap * 4 - (pos[i] + shift) * (gap / 2);
    const t = svg.createSvg("text", { attr: { x: 26 + i * 10, y: y + (sig.type === "#" ? 6 : 4) } });
    t.textContent = sig.type === "#" ? "♯" : "♭";
  }
  wrap.append(svg);
  wrap.createSpan({ cls: "cp-sig-text", text: sig.count ? (sig.type === "#" ? "♯" : "♭").repeat(sig.count) : ui.key.noAccidentals });
  if (sig.count) wrap.createSpan({ cls: "cp-muted", text: sig.notes.map((n) => th.prettyNote(n, german)).join(" ") });
  return wrap;
}

/**
 * The blocks of a column in reading order, grouped into chunks that stay together:
 * whole sections, or the label and lines of a `.cp-split` section; a label stays with
 * the line after it, and blocks side by side (inline) stay together.
 */
function measureChunks(col: HTMLElement): Chunk[] {
  const chunks: Chunk[] = [];
  let prev: Element | null = null;
  const add = (el: Element, sec: Element | null) => {
    const r = el.getBoundingClientRect();
    const last = chunks[chunks.length - 1];
    if (last && (prev?.matches(".cp-section-label") || r.top < last.bottom - 0.5)) {
      last.items.push({ el, sec });
      last.bottom = Math.max(last.bottom, r.bottom);
    } else chunks.push({ items: [{ el, sec }], top: r.top, bottom: r.bottom });
    prev = el;
  };
  for (const el of [...col.children]) {
    if (el.matches(".cp-section.cp-split") && el.childElementCount) {
      for (const child of [...el.children]) add(child, el);
    } else add(el, null);
  }
  return chunks;
}

/** First chunk of every column when each column takes chunks while they fit into `height`. */
function columnStarts(chunks: Chunk[], height: number): number[] {
  const starts = [0];
  let top = chunks[0].top, bottom = chunks[0].bottom;
  for (let i = 1; i < chunks.length; i++) {
    const c = chunks[i];
    if (Math.max(bottom, c.bottom) - top > height + 0.5) {
      starts.push(i);
      top = c.top;
      bottom = c.bottom;
    } else bottom = Math.max(bottom, c.bottom);
  }
  return starts;
}

export { Platform };
