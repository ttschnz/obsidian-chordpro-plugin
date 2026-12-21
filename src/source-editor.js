// Source mode: a CodeMirror 6 editor (provided by Obsidian at runtime) with
// ChordPro highlighting for [chords], {directives} and # comments.
import { EditorView, Decoration, MatchDecorator, ViewPlugin, keymap, drawSelection, highlightActiveLine } from "@codemirror/view";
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
  constructor(view) { this.decorations = matcher.createDeco(view); }
  update(u) { this.decorations = matcher.updateDeco(u, this.decorations); }
}, { decorations: (v) => v.decorations });

/**
 * Create the editor. Returns {view, getText(), setText(text), focus(), destroy()}.
 * onChange(text) is called after every document change.
 */
export function createSourceEditor(parent, text, onChange) {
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
    setText(t) {
      if (t === view.state.doc.toString()) return;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: t } });
    },
    focus: () => view.focus(),
    destroy: () => view.destroy(),
  };
}
