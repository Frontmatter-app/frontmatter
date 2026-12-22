import { EditorState, Range, StateField } from '@codemirror/state';
import { Decoration, DecorationSet, EditorView } from '@codemirror/view';
import {
  docMetaField,
  getActiveLineSpans,
  sortRanges,
  spansOverlap,
} from './markdownAnalysis';
import { ImageWidget, MathWidget, TableWidget, preloadKatex } from './widgets';
import { DiagramWidget } from './diagramWidget';
import { getSettings } from '../../../settings/settingsStore';
import { refreshInlinePreviewEffect } from './settingsRefresh';

/**
 * Block previews stay rendered until a caret or selection enters the block's
 * own lines (`PROXIMITY_MARGIN = 0`). With a 1-line margin, typing or arrowing
 * onto the line immediately above or below a table collapsed the table and
 * shifted the document underneath the cursor.
 */
const PROXIMITY_MARGIN = 0;

function buildBlockDecorations(state: EditorState): DecorationSet {
  try {
    const activeSpans = getActiveLineSpans(state);
    const { tables, blockImages, mathBlocks, diagrams, references } = state.field(docMetaField);
    const builder: Range<Decoration>[] = [];

    const lp = getSettings().livePreview;

    if (lp.tables) {
      for (const table of tables) {
        const isNearby = spansOverlap(activeSpans, table.startLine, table.endLine, PROXIMITY_MARGIN);
        if (!isNearby) {
          builder.push(
            Decoration.replace({
              widget: new TableWidget(table.raw, references, table.from),
              block: true,
              inclusive: false,
            }).range(table.from, table.to),
          );
        }
      }
    }

    if (lp.images) {
      for (const image of blockImages) {
        const isNearby = spansOverlap(activeSpans, image.startLine, image.endLine, PROXIMITY_MARGIN);
        if (!isNearby) {
          const decoration = lp.hideSyntax.images
            ? Decoration.replace({
                widget: new ImageWidget(image.url, image.alt, false, image.from, image.to),
                block: true,
                inclusive: false,
              }).range(image.from, image.to)
            : Decoration.widget({
                widget: new ImageWidget(image.url, image.alt, false, image.from, image.to),
                block: true,
                side: 1,
              }).range(image.to);

          builder.push(decoration);
        }
      }
    }

    if (lp.math) {
      if (mathBlocks.length > 0) preloadKatex();
      for (const block of mathBlocks) {
        const isNearby = spansOverlap(activeSpans, block.startLine, block.endLine, PROXIMITY_MARGIN);
        if (!isNearby) {
          const decoration = lp.hideSyntax.math
            ? Decoration.replace({
                widget: new MathWidget(block.formula, true, block.from, block.to),
                block: true,
                inclusive: false,
              }).range(block.from, block.to)
            : Decoration.widget({
                widget: new MathWidget(block.formula, true, block.from, block.to),
                block: true,
                side: 1,
              }).range(block.to);

          builder.push(decoration);
        }
      }
    }

    if (lp.diagrams) {
      for (const diagram of diagrams) {
        const isNearby = spansOverlap(activeSpans, diagram.startLine, diagram.endLine, PROXIMITY_MARGIN);
        if (!isNearby) {
          builder.push(
            Decoration.replace({
              widget: new DiagramWidget(diagram.source, diagram.diagramType, diagram.from, diagram.to),
              block: true,
              inclusive: false,
            }).range(diagram.from, diagram.to),
          );
        }
      }
    }

    builder.sort(sortRanges);
    return Decoration.set(builder, true);
  } catch (error) {
    console.warn('[inlinePreview] buildBlockDecorations error:', error);
    return Decoration.none;
  }
}

/**
 * Which blocks the selection is currently suppressing, as a comparable string.
 *
 * A block preview collapses to its source only when a selection range overlaps
 * it. Moving any cursor elsewhere — which is most keystrokes and arrow presses
 * — need not rebuild anything.
 */
function suppressionKey(state: EditorState): string {
  const activeSpans = getActiveLineSpans(state);
  const { tables, blockImages, mathBlocks, diagrams } = state.field(docMetaField);

  let key = '';
  for (const group of [tables, blockImages, mathBlocks, diagrams]) {
    for (const block of group) {
      key += spansOverlap(activeSpans, block.startLine, block.endLine, PROXIMITY_MARGIN) ? '1' : '0';
    }
    key += '|';
  }
  return key;
}

export const blockDecorationsField = StateField.define<DecorationSet>({
  create(state) {
    return buildBlockDecorations(state);
  },
  update(decorations, tr) {
    const settingsChanged = tr.effects.some(effect => effect.is(refreshInlinePreviewEffect));
    if (settingsChanged) return buildBlockDecorations(tr.state);

    const prevMeta = tr.startState.field(docMetaField);
    const nextMeta = tr.state.field(docMetaField);

    if (tr.docChanged) {
      if (
        prevMeta.structureVersion === nextMeta.structureVersion &&
        suppressionKey(tr.startState) === suppressionKey(tr.state)
      ) {
        return decorations.map(tr.changes);
      }
      return buildBlockDecorations(tr.state);
    }

    if (prevMeta.structureVersion !== nextMeta.structureVersion) {
      return buildBlockDecorations(tr.state);
    }
    if (!tr.selection) return decorations;
    if (suppressionKey(tr.startState) === suppressionKey(tr.state)) return decorations;
    return buildBlockDecorations(tr.state);
  },
  provide: field => EditorView.decorations.from(field),
});
