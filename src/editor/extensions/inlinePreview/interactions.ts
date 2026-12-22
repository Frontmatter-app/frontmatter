import { Facet, Text, Transaction } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import { normalizeMarkdownUrl } from './markdown';
import { docMetaField } from './markdownAnalysis';
import {
  mapRenderedOffsetToMarkdown,
  parseMarkdownTableRowCells,
} from './markdownUtils';
import { resolveImageUrl } from '../../../images/imageService';
import {
  showImageContextMenu,
  type ImageInteractionContext,
} from './imageContextMenu';
import { openImageLightbox } from './imageLightbox';

export type { ImageInteractionContext };

const DEFAULT_IMAGE_CONTEXT: ImageInteractionContext = {
  documentId: null,
  ydoc: null,
  authorId: '',
  annotationManager: null,
};

const isMac = typeof navigator !== 'undefined' && /Mac|iPod|iPhone|iPad/.test(navigator.platform);
const DBLCLICK_WINDOW_MS = 450;
const DBLCLICK_MAX_DIST_PX = 16;

interface RecentImageClick {
  view: EditorView;
  url: string;
  alt: string;
  prevAnchor: number;
  prevHead: number;
  time: number;
  x: number;
  y: number;
}

let recentImageClick: RecentImageClick | null = null;

/**
 * Per-editor context for image actions (annotate, add note) so multiple views
 * never stomp on shared module-level globals.
 */
export const imageInteractionFacet = Facet.define<ImageInteractionContext, ImageInteractionContext>({
  combine: (values) => values[values.length - 1] ?? DEFAULT_IMAGE_CONTEXT,
});

function isSafePreviewUrl(rawUrl: string) {
  return normalizeMarkdownUrl(rawUrl) !== '';
}

async function openPreviewUrl(rawUrl: string) {
  if (!isSafePreviewUrl(rawUrl)) return;

  const resolvedUrl = resolveImageUrl(normalizeMarkdownUrl(rawUrl));
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('open_browser_url', { url: resolvedUrl });
  } catch {
    window.open(resolvedUrl, '_blank', 'noopener,noreferrer');
  }
}

function findElement(target: EventTarget | null, selector: string) {
  return target instanceof Element ? target.closest<HTMLElement>(selector) : null;
}

function getStage(view: EditorView): string | null {
  const el = view.dom.closest('[data-stage]');
  return el?.getAttribute('data-stage') ?? null;
}

function safePosAtDOM(view: EditorView, el: HTMLElement): number | null {
  try {
    return view.posAtDOM(el);
  } catch {
    return null;
  }
}

function resolveImageSourceRange(view: EditorView, imageEl: HTMLElement): { from: number; to: number } | null {
  if (imageEl.dataset.sourceFrom !== undefined) {
    const from = Number(imageEl.dataset.sourceFrom);
    const to = imageEl.dataset.sourceTo !== undefined ? Number(imageEl.dataset.sourceTo) : from;
    return { from, to };
  }

  const blockWrap = imageEl.closest<HTMLElement>('[data-is-block-preview]');
  const anchorEl = blockWrap ?? imageEl;
  const domPos = safePosAtDOM(view, anchorEl);
  if (domPos === null) return null;

  const meta = view.state.field(docMetaField, false);
  if (blockWrap && meta) {
    const hit = meta.blockImages.find((b) => b.from === domPos || b.to === domPos || (b.from <= domPos && domPos <= b.to));
    if (hit) return { from: hit.from, to: hit.to };
  }

  const docLen = view.state.doc.length;
  let found: { from: number; to: number } | null = null;
  syntaxTree(view.state).iterate({
    from: Math.max(0, domPos - 1),
    to: Math.min(docLen, domPos + 1),
    enter(node) {
      if (node.name === 'Image' && (node.from === domPos || node.to === domPos || (node.from <= domPos && domPos <= node.to))) {
        found = { from: node.from, to: node.to };
        return false;
      }
    },
  });

  return found ?? { from: domPos, to: domPos };
}

function resolveCheckboxMarkerFrom(view: EditorView, checkboxEl: HTMLElement): number | null {
  if (checkboxEl.dataset.sourceFrom !== undefined) {
    return Number(checkboxEl.dataset.sourceFrom);
  }
  const domPos = safePosAtDOM(view, checkboxEl);
  if (domPos === null) return null;
  const doc = view.state.doc;
  if (domPos + 3 <= doc.length && /^\[[ xX]\]$/.test(doc.sliceString(domPos, domPos + 3))) {
    return domPos;
  }
  if (domPos >= 3 && /^\[[ xX]\]$/.test(doc.sliceString(domPos - 3, domPos))) {
    return domPos - 3;
  }
  return domPos;
}

function resolveCellRenderedOffset(
  cellEl: HTMLElement,
  renderedText: string,
  event: MouseEvent,
): number | null {
  if (renderedText.length === 0) return 0;

  let textRect: DOMRect | null = null;
  try {
    const contentRange = document.createRange();
    contentRange.selectNodeContents(cellEl);
    textRect = contentRange.getBoundingClientRect();
    if (textRect.width > 0) {
      if (event.clientX <= textRect.left) return 0;
      if (event.clientX >= textRect.right) return renderedText.length;
    }
  } catch {
    textRect = null;
  }

  const docAny = document as any;
  let hitNode: Node | null = null;
  let hitOffset = 0;
  if (typeof docAny.caretPositionFromPoint === 'function') {
    const pos = docAny.caretPositionFromPoint(event.clientX, event.clientY);
    if (pos) {
      hitNode = pos.offsetNode;
      hitOffset = pos.offset;
    }
  } else if (typeof docAny.caretRangeFromPoint === 'function') {
    const range = docAny.caretRangeFromPoint(event.clientX, event.clientY);
    if (range) {
      hitNode = range.startContainer;
      hitOffset = range.startOffset;
    }
  }

  if (hitNode && cellEl.contains(hitNode)) {
    try {
      const prefix = document.createRange();
      prefix.setStart(cellEl, 0);
      prefix.setEnd(hitNode, hitOffset);
      return prefix.toString().length;
    } catch {
      // Fall through to geometric interpolation
    }
  }

  const box = textRect && textRect.width > 0 ? textRect : cellEl.getBoundingClientRect();
  if (box.width > 0) {
    const ratio = Math.max(0, Math.min(1, (event.clientX - box.left) / box.width));
    return Math.round(ratio * renderedText.length);
  }

  return null;
}

export function resolveTableClickPos(
  doc: Text,
  tableFrom: number,
  tableTo: number,
  wrapEl: HTMLElement,
  event: MouseEvent,
): number {
  const rowEl = findElement(event.target, 'tr[data-table-line]');
  if (!rowEl || rowEl.dataset.tableLine === undefined) {
    const rect = wrapEl.getBoundingClientRect();
    if (rect.height > 0 && event.clientY > rect.top + rect.height / 2) {
      return tableTo;
    }
    return tableFrom;
  }

  const lineOffset = Number(rowEl.dataset.tableLine);
  const headerLineNum = doc.lineAt(tableFrom).number;
  const targetLineNum = Math.min(Math.max(1, headerLineNum + lineOffset), doc.lines);
  const line = doc.line(targetLineNum);
  const cells = parseMarkdownTableRowCells(line.text, line.from);

  const cellEl = findElement(event.target, 'td[data-table-col], th[data-table-col]');
  if (!cellEl || cellEl.dataset.tableCol === undefined) {
    return cells[0]?.trimFrom ?? line.from;
  }

  const colIndex = Number(cellEl.dataset.tableCol);
  if (colIndex >= cells.length) {
    return line.to;
  }

  const cell = cells[colIndex];
  if (cell.trimFrom === cell.trimTo) {
    return cell.trimFrom;
  }

  const rawTrimmed = doc.sliceString(cell.trimFrom, cell.trimTo);
  const renderedText = cellEl.textContent ?? '';
  const renderedOffset = resolveCellRenderedOffset(cellEl, renderedText, event);
  if (renderedOffset === null) {
    return cell.trimFrom;
  }

  return cell.trimFrom + mapRenderedOffsetToMarkdown(rawTrimmed, renderedText, renderedOffset);
}

function resolveBlockPreviewClickPos(
  view: EditorView,
  blockPreview: HTMLElement,
  event: MouseEvent,
): number | null {
  if (blockPreview.dataset.sourceFrom !== undefined && blockPreview.dataset.blockPreviewKind !== 'table') {
    return Number(blockPreview.dataset.sourceFrom);
  }

  const domPos = blockPreview.dataset.sourceFrom !== undefined
    ? Number(blockPreview.dataset.sourceFrom)
    : safePosAtDOM(view, blockPreview);
  if (domPos === null) return null;

  const doc = view.state.doc;
  const meta = view.state.field(docMetaField, false);
  const kind = blockPreview.dataset.blockPreviewKind;

  if (kind === 'table') {
    const table = meta?.tables.find((t) => t.from === domPos || (t.from <= domPos && domPos <= t.to));
    const from = table?.from ?? domPos;
    const to = table?.to ?? domPos;
    return resolveTableClickPos(doc, from, to, blockPreview, event);
  }

  if (kind === 'diagram' && meta) {
    const diagram = meta.diagrams.find((d) => d.from === domPos || (d.from <= domPos && domPos <= d.to));
    if (diagram) {
      return diagram.startLine + 1 < diagram.endLine
        ? doc.line(diagram.startLine + 1).from
        : doc.line(diagram.startLine).to;
    }
  }

  if (kind === 'math' && meta) {
    const math = meta.mathBlocks.find((m) => m.from === domPos || m.to === domPos || (m.from <= domPos && domPos <= m.to));
    if (math) {
      if (math.endLine > math.startLine) {
        return doc.line(math.startLine + 1).from;
      }
      const line = doc.line(math.startLine);
      const openMatch = line.text.match(/^\s*\$\$\s*/);
      return openMatch ? line.from + openMatch[0].length : line.from;
    }
  }

  return domPos;
}

function tryConsumeRecentImageDblClick(view: EditorView, event: MouseEvent): boolean {
  if (!recentImageClick || recentImageClick.view !== view) return false;
  const elapsed = performance.now() - recentImageClick.time;
  const dist = Math.hypot(event.clientX - recentImageClick.x, event.clientY - recentImageClick.y);
  if (elapsed > DBLCLICK_WINDOW_MS || dist > DBLCLICK_MAX_DIST_PX) {
    recentImageClick = null;
    return false;
  }

  const hit = recentImageClick;
  recentImageClick = null;
  event.preventDefault();
  event.stopPropagation();

  // Restore the selection from before the first click so the image preview
  // re-renders cleanly behind the lightbox instead of leaving raw syntax open.
  const maxPos = view.state.doc.length;
  view.dispatch({
    selection: {
      anchor: Math.min(hit.prevAnchor, maxPos),
      head: Math.min(hit.prevHead, maxPos),
    },
  });
  openImageLightbox(hit.url, hit.alt);
  return true;
}

export const inlinePreviewInteractions = EditorView.domEventHandlers({
  mousedown(event, view) {
    // Allow Cmd/Ctrl-click on inline or table links without collapsing the
    // preview or jumping the caret on mousedown before `click` fires.
    const link = findElement(event.target, 'a[data-inline-preview-link]');
    if (link?.dataset.inlinePreviewLink && event.button === 0 && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      event.stopPropagation();
      return true;
    }

    const image = findElement(event.target, '[data-inline-preview-image]');
    const isContextClick = event.button === 2 || (isMac && event.button === 0 && event.ctrlKey);
    if (isContextClick) {
      // Return `true` without calling `event.preventDefault()`: CodeMirror skips
      // its own mousedown caret-move (preserving the `<img>` in the DOM), while
      // WebKit/WKWebView still dispatches the subsequent `contextmenu` event.
      return Boolean(image);
    }

    if (event.button !== 0) return false;

    // Second click of a double-click after click 1 collapsed the `<img>` into
    // raw markdown text.
    if (event.detail >= 2 && tryConsumeRecentImageDblClick(view, event)) {
      return true;
    }

    if (image?.dataset.imageUrl) {
      const range = resolveImageSourceRange(view, image);
      if (range) {
        event.preventDefault();
        event.stopPropagation();

        const prevSel = view.state.selection.main;
        recentImageClick = {
          view,
          url: image.dataset.imageUrl,
          alt: image.dataset.imageAlt || '',
          prevAnchor: prevSel.anchor,
          prevHead: prevSel.head,
          time: performance.now(),
          x: event.clientX,
          y: event.clientY,
        };

        if (!view.state.readOnly) {
          view.dispatch({
            selection: { anchor: range.from, head: range.from },
            scrollIntoView: true,
          });
        }
        view.focus();
        return true;
      }
    }

    const checkbox = findElement(event.target, '.cm-task-preview-checkbox');
    if (checkbox) {
      event.preventDefault();
      event.stopPropagation();
      if (view.state.readOnly) return true;

      const from = resolveCheckboxMarkerFrom(view, checkbox);
      if (from !== null && from >= 0 && from + 3 <= view.state.doc.length) {
        const marker = view.state.doc.sliceString(from, from + 3);
        if (/^\[[ xX]\]$/.test(marker)) {
          const checked = marker[1] !== ' ';
          // Keep the existing selection where it is so toggling checkboxes
          // does not jump onto the task line and collapse the checkbox widget.
          view.dispatch({
            changes: { from: from + 1, to: from + 2, insert: checked ? ' ' : 'x' },
            annotations: Transaction.userEvent.of('input'),
          });
        }
      }
      return true;
    }

    const blockPreview = findElement(event.target, '[data-is-block-preview]');
    if (blockPreview) {
      if (view.state.readOnly) return false;
      const pos = resolveBlockPreviewClickPos(view, blockPreview, event);
      if (pos !== null) {
        event.preventDefault();
        event.stopPropagation();
        const clamped = Math.max(0, Math.min(pos, view.state.doc.length));
        view.dispatch({
          selection: { anchor: clamped, head: clamped },
          scrollIntoView: true,
        });
        view.focus();
        return true;
      }
    }

    return false;
  },

  click(event) {
    const link = findElement(event.target, 'a[data-inline-preview-link]');
    if (!link) return false;

    // Prevent native anchor navigation so plain clicks in read-only previews
    // never navigate the app webview away from Frontmatter.
    event.preventDefault();

    if ((event.metaKey || event.ctrlKey) && link.dataset.inlinePreviewLink) {
      event.stopPropagation();
      void openPreviewUrl(link.dataset.inlinePreviewLink);
      return true;
    }

    return false;
  },

  dblclick(event, view) {
    const image = findElement(event.target, '[data-inline-preview-image]');
    if (image?.dataset.imageUrl) {
      recentImageClick = null;
      event.preventDefault();
      event.stopPropagation();
      openImageLightbox(image.dataset.imageUrl, image.dataset.imageAlt);
      return true;
    }

    if (tryConsumeRecentImageDblClick(view, event)) {
      return true;
    }

    return false;
  },

  contextmenu(event, view) {
    const image = findElement(event.target, '[data-inline-preview-image]');
    if (!image?.dataset.imageUrl) return false;

    const stage = getStage(view);
    event.preventDefault();
    event.stopPropagation();
    const range = resolveImageSourceRange(view, image);
    const context = view.state.facet(imageInteractionFacet);
    const canAnnotate =
      !view.state.readOnly && (stage === 'revise' || stage === 'write') && Boolean(context.documentId);
    showImageContextMenu(
      event.clientX,
      event.clientY,
      image.dataset.imageUrl,
      image.dataset.imageAlt || '',
      canAnnotate ? context : { ...context, documentId: null, annotationManager: null },
      range?.from,
      range?.to,
    );
    return true;
  },
});
