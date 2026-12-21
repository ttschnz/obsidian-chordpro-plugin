// Source mode: a CodeMirror 6 editor (provided by Obsidian at runtime) with
// ChordPro highlighting for [chords], {directives} and # comments.
import { EditorView, Decoration, MatchDecorator, ViewPlugin, keymap, drawSelection, highlightActiveLine } from "@codemirror/view";
import type { DecorationSet, ViewUpdate } from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import { history, historyKeymap, defaultKeymap, indentWithTab } from "@codemirror/commands";

const chordDeco = Decoration.mark({ class: "cp-src-chord" });
const directiveDeco = Decoration.mark({ class: "cp-src-directive" });
const commentDeco = Decoration.mark({ class: "cp-src-comment" });

const matcher = new MatchDecorator({
  regexp: /(\[[^\]\n]*\])|(^\s*\{[^}\n]*\}\s*$)|(^\s*#.*$)/gm,
  decoration: (m) => (m[1] ? chordDeco : m[2] ? directiveDeco : commentDeco),
});

const highlighter = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) { this.decorations = matcher.createDeco(view); }
  update(u: ViewUpdate) { this.decorations = matcher.updateDeco(u, this.decorations); }
}, { decorations: (v) => v.decorations });

export interface SourceEditor {
  view: EditorView;
  getText(): string;
  setText(text: string): void;
  focus(): void;
  /** put the cursor on line n (0-based) and scroll it to the middle */
  revealLine(n: number): void;
  destroy(): void;
}

/** Create the editor. onChange(text) is called after every document change. */
export function createSourceEditor(parent: HTMLElement, text: string, onChange: (text: string) => void): SourceEditor {
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: text,
      extensions: [
        history(),
        drawSelection(),
        highlightActiveLine(),
        EditorView.lineWrapping,
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        highlighter,
        EditorView.updateListener.of((u) => { if (u.docChanged) onChange(u.state.doc.toString()); }),
        EditorView.theme({ "&": { height: "100%" }, ".cm-scroller": { fontFamily: "var(--font-monospace)" } }),
      ],
    }),
  });
  return {
    view,
    getText: () => view.state.doc.toString(),
    setText(t: string) {
      if (t === view.state.doc.toString()) return;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: t } });
    },
    focus: () => view.focus(),
    revealLine: (n: number) => {
      const line = view.state.doc.line(Math.min(Math.max(n + 1, 1), view.state.doc.lines));
      view.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y: "center" }) });
    },
    destroy: () => view.destroy(),
  };
}
