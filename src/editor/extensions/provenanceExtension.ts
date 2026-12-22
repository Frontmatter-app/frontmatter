import {
  Annotation,
  Extension,
  StateEffect,
  StateField,
  type Range,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view';
import type * as Y from 'yjs';
import {
  addSpans,
  decodeSpans,
  encodeSpans,
  extractRelativeSpans,
  mapSpansThroughChanges,
  type ProvenanceSpan,
} from './provenanceCore';

export type { ProvenanceSpan };

/** Custom clipboard MIME type marking copies/cuts made inside Frontmatter. */
export const PROVENANCE_CLIPBOARD_MIME = 'application/x-frontmatter-provenance';

/** Y.Doc map name and key used to persist spans alongside the document. */
const YJS_MAP_NAME = 'provenance';
const YJS_SPANS_KEY = 'spans';
const YJS_ORIGIN = 'provenance-update';

export type PasteOrigin =
  | { kind: 'external' }
  | { kind: 'internal'; relativeSpans: ProvenanceSpan[] };

/** Optional explicit annotation for tests or programmatic paste commands. */
export const pasteProvenanceAnnotation = Annotation.define<PasteOrigin>();

/** Replace all tracked provenance spans (e.g. clear or hydrate). */
export const setProvenanceEffect = StateEffect.define<ProvenanceSpan[]>();

/** Show or hide provenance highlights without discarding tracked spans. */
export const setProvenanceVisibleEffect = StateEffect.define<boolean>();

const externalMark = Decoration.mark({ class: 'cm-provenance-external' });

export const provenanceTheme = EditorView.theme({
  '.cm-provenance-external': {
    color: 'var(--editor-provenance-color, var(--editor-accent))',
  },
  '.cm-provenance-external *': {
    color: 'var(--editor-provenance-color, var(--editor-accent)) !important',
  },
});

interface ClipboardFallback {
  text: string;
  relativeSpans: ProvenanceSpan[];
  windowBlurred: boolean;
}

/**
 * Shared state for distinguishing internal copies from external pastes even
 * when a webview strips custom clipboard MIME types.
 */
const clipboardFallback: ClipboardFallback = {
  text: '',
  relativeSpans: [],
  windowBlurred: true,
};

let blurListenerAttached = false;
function ensureBlurListener() {
  if (blurListenerAttached || typeof window === 'undefined') return;
  blurListenerAttached = true;
  window.addEventListener('blur', () => {
    clipboardFallback.windowBlurred = true;
  });
}

function readSpansFromYDoc(ydoc: Y.Doc | null | undefined, maxLen: number): ProvenanceSpan[] {
  if (!ydoc) return [];
  try {
    const raw = ydoc.getMap<string>(YJS_MAP_NAME).get(YJS_SPANS_KEY);
    return decodeSpans(raw, maxLen);
  } catch {
    return [];
  }
}

function writeSpansToYDoc(ydoc: Y.Doc | null | undefined, spans: ProvenanceSpan[]) {
  if (!ydoc) return;
  const encoded = encodeSpans(spans);
  const map = ydoc.getMap<string>(YJS_MAP_NAME);
  if (map.get(YJS_SPANS_KEY) === encoded) return;
  ydoc.transact(() => {
    map.set(YJS_SPANS_KEY, encoded);
  }, YJS_ORIGIN);
}

export interface ProvenanceOptions {
  /** Initial highlight visibility. Defaults to `true`. */
  visible?: boolean;
}

/**
 * Tracks externally pasted text ranges at character granularity.
 *
 * - External pastes are colored with `--editor-provenance-color` (falling back
 *   to the theme's `--editor-accent`).
 * - Editing pasted words turns only the newly typed characters back to the
 *   default text color, while untouched pasted characters keep their color.
 * - Copies/cuts made inside Frontmatter preserve per-character provenance.
 */
export function provenanceExtension(
  ytext?: Y.Text | null,
  options: ProvenanceOptions = {},
): Extension {
  ensureBlurListener();

  const ydoc = ytext?.doc ?? null;
  let pendingPaste: PasteOrigin | null = null;
  let pendingTimer: ReturnType<typeof setTimeout> | null = null;

  const setPendingPaste = (origin: PasteOrigin | null) => {
    pendingPaste = origin;
    if (pendingTimer !== null) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
    if (origin !== null) {
      // Clear if the paste was prevented (e.g. an image paste handled elsewhere).
      pendingTimer = setTimeout(() => {
        pendingPaste = null;
        pendingTimer = null;
      }, 0);
    }
  };

  const consumePendingPaste = (): PasteOrigin => {
    const origin = pendingPaste ?? { kind: 'external' };
    setPendingPaste(null);
    return origin;
  };

  const visibleField = StateField.define<boolean>({
    create: () => options.visible ?? true,
    update(value, tr) {
      for (const effect of tr.effects) {
        if (effect.is(setProvenanceVisibleEffect)) return effect.value;
      }
      return value;
    },
  });

  const spansField = StateField.define<ProvenanceSpan[]>({
    create(state) {
      return readSpansFromYDoc(ydoc, state.doc.length);
    },
    update(spans, tr) {
      let next = spans;

      for (const effect of tr.effects) {
        if (effect.is(setProvenanceEffect)) {
          return addSpans([], effect.value, tr.state.doc.length);
        }
      }

      if (!tr.docChanged) return next;

      next = mapSpansThroughChanges(next, tr.changes);

      const explicitOrigin = tr.annotation(pasteProvenanceAnnotation);
      const isPaste = explicitOrigin !== undefined || tr.isUserEvent('input.paste');

      if (isPaste) {
        const origin = explicitOrigin ?? consumePendingPaste();
        const added: ProvenanceSpan[] = [];

        tr.changes.iterChanges((_fromA, _toA, fromB, toB) => {
          if (toB <= fromB) return;
          if (origin.kind === 'external') {
            added.push({ from: fromB, to: toB });
          } else {
            const len = toB - fromB;
            for (const rel of origin.relativeSpans) {
              const clampedFrom = Math.max(0, Math.min(len, rel.from));
              const clampedTo = Math.max(0, Math.min(len, rel.to));
              if (clampedTo > clampedFrom) {
                added.push({ from: fromB + clampedFrom, to: fromB + clampedTo });
              }
            }
          }
        });

        if (added.length > 0) {
          next = addSpans(next, added, tr.state.doc.length);
        }
      }

      return next;
    },
  });

  const buildDecorations = (view: EditorView): DecorationSet => {
    if (!view.state.field(visibleField)) return Decoration.none;

    const spans = view.state.field(spansField);
    if (spans.length === 0) return Decoration.none;

    const docLen = view.state.doc.length;
    const { from: vpFrom, to: vpTo } = view.viewport;
    const ranges: Range<Decoration>[] = [];

    for (const span of spans) {
      if (span.to <= vpFrom) continue;
      if (span.from >= vpTo) break;
      const from = Math.max(0, span.from);
      const to = Math.min(docLen, span.to);
      if (to > from) {
        ranges.push(externalMark.range(from, to));
      }
    }

    return Decoration.set(ranges, true);
  };

  const plugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;

      constructor(view: EditorView) {
        this.decorations = buildDecorations(view);
      }

      update(update: ViewUpdate) {
        const prevSpans = update.startState.field(spansField);
        const nextSpans = update.state.field(spansField);
        const spansChanged = prevSpans !== nextSpans;
        const visibleChanged =
          update.startState.field(visibleField) !== update.state.field(visibleField);

        if (spansChanged) {
          writeSpansToYDoc(ydoc, nextSpans);
        }

        if (spansChanged || visibleChanged || update.viewportChanged || update.docChanged) {
          this.decorations = buildDecorations(update.view);
        }
      }

      destroy() {
        if (pendingTimer !== null) {
          clearTimeout(pendingTimer);
          pendingTimer = null;
        }
      }
    },
    {
      decorations: (v) => v.decorations,
    },
  );

  const captureInternalCopy = (event: ClipboardEvent, view: EditorView) => {
    const sel = view.state.selection.main;
    if (sel.empty) return false;
    const spans = view.state.field(spansField);
    const relativeSpans = extractRelativeSpans(spans, sel.from, sel.to);
    const text = view.state.sliceDoc(sel.from, sel.to);

    clipboardFallback.text = text;
    clipboardFallback.relativeSpans = relativeSpans;
    clipboardFallback.windowBlurred = false;

    try {
      event.clipboardData?.setData(PROVENANCE_CLIPBOARD_MIME, encodeSpans(relativeSpans));
    } catch {
      // Clipboard API may deny custom MIME writes in restricted environments.
    }
    return false;
  };

  const domHandlers = EditorView.domEventHandlers({
    copy: captureInternalCopy,
    cut: captureInternalCopy,
    paste(event) {
      const data = event.clipboardData;
      if (!data) {
        setPendingPaste({ kind: 'external' });
        return false;
      }

      const plainText = data.getData('text/plain');
      if (!plainText) {
        // Likely an image/file paste; leave it alone.
        setPendingPaste(null);
        return false;
      }

      const mimePayload = data.getData(PROVENANCE_CLIPBOARD_MIME);
      if (mimePayload) {
        setPendingPaste({
          kind: 'internal',
          relativeSpans: decodeSpans(mimePayload, plainText.length),
        });
        return false;
      }

      // Fallback when WebKit strips custom MIME types during same-window copy/paste.
      if (!clipboardFallback.windowBlurred && plainText === clipboardFallback.text) {
        setPendingPaste({
          kind: 'internal',
          relativeSpans: clipboardFallback.relativeSpans,
        });
        return false;
      }

      setPendingPaste({ kind: 'external' });
      return false;
    },
  });

  // Expose spans getter safely on the field so external tests/tools can inspect without leaking internals.
  return [visibleField, spansField, plugin, domHandlers, provenanceTheme];
}

/** Clears all tracked provenance spans in the given editor view. */
export function clearProvenance(view: EditorView): void {
  view.dispatch({ effects: setProvenanceEffect.of([]) });
}
