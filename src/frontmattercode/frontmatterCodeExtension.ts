import { syntaxTree } from '@codemirror/language';
import { EditorState, Range, StateField, type Extension } from '@codemirror/state';
import { Decoration, DecorationSet, EditorView } from '@codemirror/view';
import { getSettings } from '../settings/settingsStore';
import { parseFrontmatterCodeBlock } from './parseBlock';
import { FrontmatterCodeWidget } from './frontmatterCodeWidget';
import type { FrontmatterCodeFolderPort } from './types';

export interface FrontmatterCodeExtensionOptions {
  documentPath?: string;
  port?: FrontmatterCodeFolderPort;
}

interface ParsedBlock {
  startLine: number;
  endLine: number;
  from: number;
  to: number;
  rawSource: string;
  info: string;
  body: string;
}

function findFrontmatterCodeBlocks(state: EditorState): ParsedBlock[] {
  const blocks: ParsedBlock[] = [];
  const doc = state.doc;

  syntaxTree(state).iterate({
    enter(node) {
      if (node.name !== 'FencedCode') return;
      const startLineObj = doc.lineAt(node.from);
      const endLineObj = doc.lineAt(node.to);

      const openingText = startLineObj.text.trim();
      const fenceMatch = /^(`{3,}|~{3,})(.*)$/.exec(openingText);
      if (!fenceMatch) return;

      const info = fenceMatch[2].trim();
      if (!/^(?:sandbox|play)(?:\s|$)/i.test(info)) return;

      const bodyFrom = Math.min(startLineObj.to + 1, node.to);
      const closingLineText = endLineObj.text.trim();
      const hasClosingFence =
        endLineObj.number > startLineObj.number && /^(`{3,}|~{3,})\s*$/.test(closingLineText);
      const bodyTo = hasClosingFence ? Math.max(bodyFrom, endLineObj.from - 1) : node.to;
      const body = bodyTo > bodyFrom ? doc.sliceString(bodyFrom, bodyTo) : '';

      blocks.push({
        startLine: startLineObj.number,
        endLine: endLineObj.number,
        from: startLineObj.from,
        to: endLineObj.to,
        rawSource: doc.sliceString(startLineObj.from, endLineObj.to),
        info,
        body,
      });
    },
  });

  return blocks;
}

function selectionOverlaps(state: EditorState, startLine: number, endLine: number): boolean {
  const doc = state.doc;
  for (const range of state.selection.ranges) {
    const selStart = doc.lineAt(range.from).number;
    const selEnd = range.empty ? selStart : doc.lineAt(range.to).number;
    if (selStart <= endLine && selEnd >= startLine) return true;
  }
  return false;
}

function buildDecorations(
  state: EditorState,
  options: FrontmatterCodeExtensionOptions,
): DecorationSet {
  if (!getSettings().frontmatterCodeEnabled) return Decoration.none;

  const blocks = findFrontmatterCodeBlocks(state);
  if (blocks.length === 0) return Decoration.none;

  const decorations: Range<Decoration>[] = [];
  for (const block of blocks) {
    if (selectionOverlaps(state, block.startLine, block.endLine)) continue;

    const spec = parseFrontmatterCodeBlock(block.info, block.body);
    if (!spec) continue;

    decorations.push(
      Decoration.replace({
        widget: new FrontmatterCodeWidget(
          spec,
          block.rawSource,
          options.documentPath ?? '',
          options.port,
        ),
        block: true,
        inclusive: false,
      }).range(block.from, block.to),
    );
  }

  return Decoration.set(decorations, true);
}

const frontmatterCodeTheme = EditorView.baseTheme({
  '.cm-fmcode-preview': {
    margin: '12px 0',
  },
  '.cm-fmcode-btn': {
    appearance: 'none',
    border: '1px solid var(--border-color, #d0d7de)',
    borderRadius: '6px',
    padding: '4px 10px',
    fontSize: '12px',
    fontWeight: 600,
    cursor: 'pointer',
    backgroundColor: 'var(--bg-primary, #ffffff)',
    color: 'inherit',
  },
  '.cm-fmcode-empty': {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: '8px',
    padding: '14px 16px',
    fontSize: '13px',
    border: '1px solid var(--border-color, #d0d7de)',
    borderRadius: '8px',
    backgroundColor: 'var(--bg-secondary, #f6f8fa)',
  },
  '.cm-fmcode-cmd': {
    fontSize: '12px',
    padding: '4px 8px',
    borderRadius: '6px',
    backgroundColor: 'var(--bg-primary, #ffffff)',
    border: '1px solid var(--border-color, #d0d7de)',
  },
  '.cm-fmcode-filelist': {
    fontSize: '12px',
    opacity: 0.8,
  },
  '.cm-fmcode-record-bar': {
    display: 'flex',
    justifyContent: 'flex-end',
    marginTop: '6px',
  },
});

/**
 * CodeMirror extension rendering ```` ```frontmattercode demos/counter ````
 * blocks as interactive playground widgets when the cursor is outside the fence.
 */
export function frontmatterCodeExtension(
  options: FrontmatterCodeExtensionOptions = {},
): Extension {
  const field = StateField.define<DecorationSet>({
    create(state) {
      return buildDecorations(state, options);
    },
    update(decorations, tr) {
      if (
        tr.docChanged ||
        tr.selection ||
        syntaxTree(tr.startState) !== syntaxTree(tr.state)
      ) {
        return buildDecorations(tr.state, options);
      }
      return decorations;
    },
    provide: (f) => EditorView.decorations.from(f),
  });

  return [field, frontmatterCodeTheme];
}
