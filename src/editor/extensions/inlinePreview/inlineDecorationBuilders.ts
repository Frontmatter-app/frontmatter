import { syntaxTree } from '@codemirror/language';
import { Decoration, DecorationSet, EditorView, WidgetType } from '@codemirror/view';
import { Range } from '@codemirror/state';
import { blockDecorationsField } from './blockDecorations';
import {
  BlockedRangeIndex,
  docMetaField,
  getActiveLineSpans,
  LineSpan,
  sortRanges,
  spansOverlap,
} from './markdownAnalysis';
import { MathWidget } from './widgets';
import { getSettings } from '../../../settings/settingsStore';
import { findInlineMath } from './inlineMathUtils';
import {
  handleHeading, handleStrongEmphasis, handleEmphasis, handleStrikethrough,
  handleInlineCode, handleLink, handleUrl, handleImage, handleTaskMarker,
  handleFencedCode, handleBlockquote,
} from './inlineMarks';

export function isVisible(lineFrom: number, visibleRanges: readonly { from: number; to: number }[]) {
  if (visibleRanges.length === 0) return true;
  return visibleRanges.some(({ from, to }) => lineFrom >= from && lineFrom <= to);
}

function addReactiveSpan(spans: LineSpan[], start: number, end: number) {
  spans.push({ start, end });
}

function mergeLineSpans(spans: LineSpan[]): LineSpan[] {
  if (spans.length <= 1) return spans;
  spans.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: LineSpan[] = [spans[0]];
  for (let i = 1; i < spans.length; i++) {
    const last = merged[merged.length - 1];
    if (spans[i].start <= last.end + 1) {
      if (spans[i].end > last.end) last.end = spans[i].end;
    } else {
      merged.push(spans[i]);
    }
  }
  return merged;
}

export interface BuiltInlineDecorations {
  decorations: DecorationSet;
  atomicRanges: DecorationSet;
  /** Sorted, merged line spans whose decorations depend on active-line state. */
  reactiveSpans: LineSpan[];
}

export function buildInlineDecorations(
  view: EditorView,
  activeSpansOverride?: readonly LineSpan[],
): BuiltInlineDecorations {
  try {
    const builder: Range<Decoration>[] = [];
    const atomicBuilder: Range<Decoration>[] = [];
    const reactiveRaw: LineSpan[] = [];
    const noMathRanges: Array<{ from: number; to: number }> = [];
    const { state } = view;
    const doc = state.doc;
    const activeSpans = activeSpansOverride ?? getActiveLineSpans(state);
    const blockDecorations = state.field(blockDecorationsField, false) ?? Decoration.none;
    const blocked = new BlockedRangeIndex(blockDecorations);
    const { blockTags, fencedLines, references } = state.field(docMetaField);
    const lp = getSettings().livePreview;

    // CodeMirror parses in the background; `inlineMarkPlugin` rebuilds when
    // `syntaxTree(state)` advances, avoiding synchronous main-thread stalls.
    const tree = syntaxTree(state);

    addBlockTagDecorations(builder, reactiveRaw, blockTags, activeSpans, blocked, doc, view, lp);
    addTreeDecorations(builder, atomicBuilder, reactiveRaw, noMathRanges, view, tree, doc, activeSpans, blocked, references, lp);
    addInlineMathDecorations(builder, atomicBuilder, reactiveRaw, noMathRanges, view, doc, activeSpans, fencedLines, blocked, lp);
    addRefAttributeDecorations(builder, atomicBuilder, reactiveRaw, view, doc, activeSpans, fencedLines, blocked, lp);

    builder.sort(sortRanges);
    atomicBuilder.sort(sortRanges);
    return {
      decorations: Decoration.set(builder, true),
      atomicRanges: Decoration.set(atomicBuilder, true),
      reactiveSpans: mergeLineSpans(reactiveRaw),
    };
  } catch (error) {
    console.warn('[inlinePreview] buildDecorations error:', error);
    return { decorations: Decoration.none, atomicRanges: Decoration.none, reactiveSpans: [] };
  }
}

interface DocMetaBlockTag {
  tag: string;
  start: number;
  end: number;
}

function addBlockTagDecorations(
  builder: Range<Decoration>[],
  reactiveRaw: LineSpan[],
  blockTags: DocMetaBlockTag[],
  activeSpans: readonly LineSpan[],
  blocked: BlockedRangeIndex,
  doc: any,
  view: EditorView,
  lp: any,
) {
  if (!lp.blockTags) return;

  for (const block of blockTags) {
    addReactiveSpan(reactiveRaw, block.start, block.end);
    const startLine = doc.line(block.start);
    const endLine = doc.line(block.end);
    const hasCursor = spansOverlap(activeSpans, block.start, block.end);
    const stateClass = hasCursor || !lp.hideSyntax.blockTags ? 'cm-tag-visible' : 'cm-tag-collapsed';

    if (isVisible(startLine.from, view.visibleRanges) && !blocked.contains(startLine.from)) {
      builder.push(Decoration.line({
        attributes: { class: `cm-custom-block-tag-open cm-custom-block-tag-open-${block.tag} ${stateClass}` },
      }).range(startLine.from));
    }

    if (isVisible(endLine.from, view.visibleRanges) && !blocked.contains(endLine.from)) {
      builder.push(Decoration.line({
        attributes: { class: `cm-custom-block-tag-close cm-custom-block-tag-close-${block.tag} ${stateClass}` },
      }).range(endLine.from));
    }

    for (let lineNumber = block.start + 1; lineNumber < block.end; lineNumber++) {
      const contentLine = doc.line(lineNumber);
      if (blocked.contains(contentLine.from) || !isVisible(contentLine.from, view.visibleRanges)) continue;

      let lineClass = `cm-custom-block-content cm-custom-block-content-${block.tag}`;
      if (lineNumber === block.start + 1) {
        lineClass += ` cm-custom-block-content-first cm-custom-block-content-first-${block.tag}`;
      }
      if (lineNumber === block.end - 1) {
        lineClass += ` cm-custom-block-content-last cm-custom-block-content-last-${block.tag}`;
      }

      builder.push(Decoration.line({ attributes: { class: lineClass } }).range(contentLine.from));
    }
  }
}

function addTreeDecorations(
  builder: Range<Decoration>[],
  atomicBuilder: Range<Decoration>[],
  reactiveRaw: LineSpan[],
  noMathRanges: Array<{ from: number; to: number }>,
  view: EditorView,
  tree: any,
  doc: any,
  activeSpans: readonly LineSpan[],
  blocked: BlockedRangeIndex,
  references: any,
  lp: any,
) {
  const ranges = view.visibleRanges.length > 0
    ? view.visibleRanges
    : (view.viewport?.to > 0 ? [view.viewport] : [{ from: 0, to: doc.length }]);

  // Stack of active link bounds so child AST nodes inside a link destination
  // are skipped while inline marks and full-label linked images (`[![img](a.png)](url)`) render.
  const activeLinks: Array<{
    labelFrom: number;
    labelTo: number;
    tailFrom: number;
    tailTo: number;
    linkTo: number;
    url?: string;
    title?: string;
  }> = [];

  for (const { from, to } of ranges) {
    tree.iterate({
      from,
      to,
      enter(node: any) {
        while (
          activeLinks.length > 0 &&
          node.from >= activeLinks[activeLinks.length - 1].linkTo
        ) {
          activeLinks.pop();
        }
        for (let i = activeLinks.length - 1; i >= 0; i--) {
          const linkCtx = activeLinks[i];
          if (node.from >= linkCtx.tailFrom && node.to <= linkCtx.tailTo) return false;
        }

        const name = node.name;
        const nodeStartLine = doc.lineAt(node.from).number;
        const nodeEndLine = doc.lineAt(node.to).number;
        const isCurrentLineActive = spansOverlap(activeSpans, nodeStartLine, nodeEndLine);

        if (blocked.overlaps(node.from, node.to)) return;

        if (name.startsWith('ATXHeading')) {
          addReactiveSpan(reactiveRaw, nodeStartLine, nodeEndLine);
          handleHeading(builder, atomicBuilder, node, doc, isCurrentLineActive, lp);
          return;
        }
        if (name === 'StrongEmphasis') {
          addReactiveSpan(reactiveRaw, nodeStartLine, nodeEndLine);
          handleStrongEmphasis(builder, atomicBuilder, node, doc, isCurrentLineActive, lp);
          return;
        }
        if (name === 'Emphasis') {
          addReactiveSpan(reactiveRaw, nodeStartLine, nodeEndLine);
          handleEmphasis(builder, atomicBuilder, node, doc, isCurrentLineActive, lp);
          return;
        }
        if (name === 'Strikethrough') {
          addReactiveSpan(reactiveRaw, nodeStartLine, nodeEndLine);
          handleStrikethrough(builder, atomicBuilder, node, doc, isCurrentLineActive, lp);
          return;
        }
        if (name === 'InlineCode') {
          addReactiveSpan(reactiveRaw, nodeStartLine, nodeEndLine);
          noMathRanges.push({ from: node.from, to: node.to });
          handleInlineCode(builder, atomicBuilder, node, doc, isCurrentLineActive, lp);
          return false;
        }
        if (name === 'Link') {
          addReactiveSpan(reactiveRaw, nodeStartLine, nodeEndLine);
          const bounds = handleLink(builder, atomicBuilder, node, doc, isCurrentLineActive, lp, references);
          if (bounds) {
            noMathRanges.push({ from: bounds.tailFrom, to: bounds.tailTo });
            if (!isCurrentLineActive && lp.links) {
              activeLinks.push({
                labelFrom: bounds.labelFrom,
                labelTo: bounds.labelTo,
                tailFrom: bounds.tailFrom,
                tailTo: bounds.tailTo,
                linkTo: node.to,
                url: bounds.url,
                title: bounds.title,
              });
            }
          }
          return;
        }
        if (name === 'URL' || name === 'Autolink') {
          noMathRanges.push({ from: node.from, to: node.to });
          handleUrl(builder, node, lp);
          return false;
        }
        if (name === 'HTMLTag' || name === 'CodeBlock') {
          noMathRanges.push({ from: node.from, to: node.to });
          return false;
        }
        if (name === 'Image') {
          addReactiveSpan(reactiveRaw, nodeStartLine, nodeEndLine);
          noMathRanges.push({ from: node.from, to: node.to });
          const topLink = activeLinks[activeLinks.length - 1];
          const fullLabelLink =
            topLink && topLink.url && lp.hideSyntax.links && lp.hideSyntax.images &&
            node.from === topLink.labelFrom && node.to === topLink.labelTo
              ? { url: topLink.url, title: topLink.title }
              : undefined;
          handleImage(builder, atomicBuilder, node, doc, isCurrentLineActive, lp, references, fullLabelLink);
          return false;
        }
        if (name === 'TaskMarker') {
          addReactiveSpan(reactiveRaw, nodeStartLine, nodeEndLine);
          handleTaskMarker(builder, atomicBuilder, node, doc, isCurrentLineActive, lp);
          return false;
        }
        if (name === 'FencedCode') {
          noMathRanges.push({ from: node.from, to: node.to });
          handleFencedCode(builder, node, doc, blocked, lp);
          return false;
        }
        if (name === 'Blockquote') {
          addReactiveSpan(reactiveRaw, nodeStartLine, nodeEndLine);
          handleBlockquote(builder, atomicBuilder, node, doc, activeSpans, blocked, lp);
        }
      },
    });
  }
}

function maskExcludedSpansOnLine(
  lineText: string,
  lineFrom: number,
  lineTo: number,
  excluded: readonly { from: number; to: number }[],
): string {
  if (excluded.length === 0 || !lineText.includes('$')) return lineText;
  let chars: string[] | null = null;
  for (let i = 0; i < excluded.length; i++) {
    const ex = excluded[i];
    if (ex.to <= lineFrom || ex.from >= lineTo) continue;
    if (!chars) chars = lineText.split('');
    const start = Math.max(0, ex.from - lineFrom);
    const end = Math.min(lineText.length, ex.to - lineFrom);
    for (let k = start; k < end; k++) chars[k] = ' ';
  }
  return chars ? chars.join('') : lineText;
}

function addInlineMathDecorations(
  builder: Range<Decoration>[],
  atomicBuilder: Range<Decoration>[],
  reactiveRaw: LineSpan[],
  noMathRanges: readonly { from: number; to: number }[],
  view: EditorView,
  doc: any,
  activeSpans: readonly LineSpan[],
  fencedLines: Set<number>,
  blocked: BlockedRangeIndex,
  lp: any,
) {
  if (!lp.math) return;

  const ranges = view.visibleRanges.length > 0
    ? view.visibleRanges
    : (view.viewport?.to > 0 ? [view.viewport] : [{ from: 0, to: doc.length }]);
  for (const { from, to } of ranges) {
    const startLine = doc.lineAt(from).number;
    const endLine = doc.lineAt(to).number;
    for (let lineNumber = startLine; lineNumber <= endLine; lineNumber++) {
      if (fencedLines.has(lineNumber)) continue;

      const line = doc.line(lineNumber);
      if (!line.text.includes('$') || blocked.contains(line.from)) continue;

      const masked = maskExcludedSpansOnLine(line.text, line.from, line.to, noMathRanges);
      const matches = findInlineMath(masked);
      if (matches.length === 0) continue;

      // Always record the line as reactive before checking activeSpans so moving
      // the caret OFF an active inline-math line re-renders the formula.
      addReactiveSpan(reactiveRaw, lineNumber, lineNumber);
      if (spansOverlap(activeSpans, lineNumber, lineNumber)) continue;

      for (const math of matches) {
        const mathFrom = line.from + math.from;
        const mathTo = line.from + math.to;
        if (blocked.overlaps(mathFrom, mathTo)) continue;
        // Slice formula from the original line text (indices match 1:1).
        const formula = line.text.slice(math.from + 1, math.to - 1).trim();

        const decoration = lp.hideSyntax.math
          ? Decoration.replace({
              widget: new MathWidget(formula, false, mathFrom, mathTo),
              inclusive: false,
            }).range(mathFrom, mathTo)
          : Decoration.widget({
              widget: new MathWidget(formula, false, mathFrom, mathTo),
              block: false,
              side: 1,
            }).range(mathTo);

        builder.push(decoration);
        if (lp.hideSyntax.math) atomicBuilder.push(decoration);
      }
    }
  }
}

const STANDALONE_REF_LINE_RE = /^\s*\{\s*(?:ref|rid)\s*[:=]\s*(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_.-]+))\s*\}\s*$/;

class RefAttrBadgeWidget extends WidgetType {
  constructor(readonly refId: string) {
    super();
  }

  eq(other: RefAttrBadgeWidget) {
    return other.refId === this.refId;
  }

  ignoreEvent() {
    return false;
  }

  toDOM() {
    const pill = document.createElement('span');
    pill.className = 'ds-tag cm-ref-attr-badge';
    pill.textContent = `@${this.refId}`;
    pill.title = `Reference ID: @${this.refId} (click to edit)`;
    pill.style.cssText = 'font-family:var(--ds-font-mono, monospace);font-size:11px;opacity:0.82;cursor:pointer;';
    return pill;
  }
}

function addRefAttributeDecorations(
  builder: Range<Decoration>[],
  atomicBuilder: Range<Decoration>[],
  reactiveRaw: LineSpan[],
  view: EditorView,
  doc: any,
  activeSpans: readonly LineSpan[],
  fencedLines: Set<number>,
  blocked: BlockedRangeIndex,
  lp: any,
) {
  if (!lp.blockTags) return;

  const ranges = view.visibleRanges.length > 0
    ? view.visibleRanges
    : (view.viewport?.to > 0 ? [view.viewport] : [{ from: 0, to: doc.length }]);
  for (const { from, to } of ranges) {
    const startLine = doc.lineAt(from).number;
    const endLine = doc.lineAt(to).number;
    for (let lineNumber = startLine; lineNumber <= endLine; lineNumber++) {
      if (fencedLines.has(lineNumber)) continue;
      const line = doc.line(lineNumber);
      if (!line.text.includes('{') || blocked.contains(line.from)) continue;

      const match = STANDALONE_REF_LINE_RE.exec(line.text);
      if (!match) continue;
      const refId = match[1] ?? match[2] ?? match[3] ?? '';
      if (!refId) continue;

      addReactiveSpan(reactiveRaw, lineNumber, lineNumber);
      if (spansOverlap(activeSpans, lineNumber, lineNumber)) continue;
      if (!lp.hideSyntax.blockTags || blocked.overlaps(line.from, line.to)) continue;

      const deco = Decoration.replace({
        widget: new RefAttrBadgeWidget(refId),
        inclusive: false,
      }).range(line.from, line.to);
      builder.push(deco);
      atomicBuilder.push(deco);
    }
  }
}
