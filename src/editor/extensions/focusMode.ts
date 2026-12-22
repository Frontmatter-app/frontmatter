import { Extension, StateEffect } from "@codemirror/state";
import {
  ViewPlugin,
  Decoration,
  DecorationSet,
  EditorView,
  ViewUpdate,
} from "@codemirror/view";

/** Effect to notify CodeMirror directly when focus mode is toggled. */
export const setFocusModeEffect = StateEffect.define<boolean>();

const focusLineDeco = Decoration.line({ class: "cm-focus-line" });
const inactiveLineDeco = Decoration.line({ class: "cm-inactive-line" });

const focusPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    active: boolean;

    constructor(view: EditorView) {
      this.active =
        !!view.dom.closest(".focus-mode-active") ||
        (typeof document !== 'undefined' && document.body.getAttribute('data-focus-mode') === 'true');
      this.decorations = this.buildDeco(view);
    }

    update(update: ViewUpdate) {
      let effectToggled = false;
      for (const tr of update.transactions) {
        for (const effect of tr.effects) {
          if (effect.is(setFocusModeEffect)) {
            this.active = effect.value;
            effectToggled = true;
          }
        }
      }

      const domActive =
        !!update.view.dom.closest(".focus-mode-active") ||
        (typeof document !== 'undefined' && document.body.getAttribute('data-focus-mode') === 'true');

      if (!effectToggled && this.active !== domActive) {
        this.active = domActive;
        effectToggled = true;
      }

      if (
        effectToggled ||
        (this.active && (update.docChanged || update.selectionSet || update.viewportChanged))
      ) {
        this.decorations = this.buildDeco(update.view);
      }
    }

    buildDeco(view: EditorView) {
      if (!this.active) return Decoration.none;

      const { state } = view;
      if (state.doc.length === 0) {
        return Decoration.set([focusLineDeco.range(0, 0)], true);
      }

      const builder = [];
      const cursorLineContent = state.doc.lineAt(state.selection.main.head);

      const isLargeDoc = state.doc.lines > 1000;
      const startLine = isLargeDoc
        ? Math.max(1, state.doc.lineAt(view.viewport.from).number - 30)
        : 1;
      const endLine = isLargeDoc
        ? Math.min(state.doc.lines, state.doc.lineAt(view.viewport.to).number + 30)
        : state.doc.lines;

      for (let i = startLine; i <= endLine; i++) {
        const line = state.doc.line(i);
        if (line.number === cursorLineContent.number) {
          builder.push(focusLineDeco.range(line.from, line.from));
        } else {
          builder.push(inactiveLineDeco.range(line.from, line.from));
        }
      }

      return Decoration.set(builder, true);
    }
  },
  {
    decorations: (v) => v.decorations,
  },
);

export const focusModeTheme = EditorView.theme({
  ".focus-mode-active .cm-inactive-line, .focus-mode-active .cm-block-preview": {
    opacity: 0.22,
    filter: "blur(0.4px)",
    transition: "opacity 0.25s cubic-bezier(0.4, 0, 0.2, 1), filter 0.25s cubic-bezier(0.4, 0, 0.2, 1)",
  },
  ".focus-mode-active .cm-focus-line": {
    opacity: 1,
    filter: "none",
    transition: "opacity 0.25s cubic-bezier(0.4, 0, 0.2, 1), filter 0.25s cubic-bezier(0.4, 0, 0.2, 1)",
  },
});

export const focusModeExtension = (): Extension => {
  return [focusPlugin, focusModeTheme];
};
