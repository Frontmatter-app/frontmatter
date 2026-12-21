import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';
import { refreshInlinePreviewEffect } from './settingsRefresh';
import { buildInlineDecorations } from './inlineDecorationBuilders';

function activeLineKey(state: EditorView['state']): string {
  const sel = state.selection.main;
  const start = state.doc.lineAt(sel.from).number;
  const end = state.doc.lineAt(sel.to).number;
  return `${start}:${end}`;
}

export const inlineMarkPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    atomicRanges: DecorationSet;
    lastActiveLines: string;

    constructor(view: EditorView) {
      const built = buildInlineDecorations(view);
      this.decorations = built.decorations;
      this.atomicRanges = built.atomicRanges;
      this.lastActiveLines = activeLineKey(view.state);
    }

    update(update: ViewUpdate) {
      const settingsChanged = update.transactions.some(tr => tr.effects.some(effect => effect.is(refreshInlinePreviewEffect)));
      const treeChanged = syntaxTree(update.state) !== syntaxTree(update.startState);
      const nextActiveLines = activeLineKey(update.state);
      const activeLinesChanged = nextActiveLines !== this.lastActiveLines;

      if (!update.docChanged && !update.viewportChanged && !activeLinesChanged && !settingsChanged && !treeChanged) return;

      this.lastActiveLines = nextActiveLines;
      const built = buildInlineDecorations(update.view);
      this.decorations = built.decorations;
      this.atomicRanges = built.atomicRanges;

      if (activeLinesChanged) {
        update.view.requestMeasure();
      }
    }
  },
  {
    decorations: value => value.decorations,
    provide: plugin => EditorView.atomicRanges.of(view => {
      const value = view.plugin(plugin);
      return value ? value.atomicRanges : Decoration.none;
    }),
  },
);
