import { EditorState, StateField, StateEffect, Range } from '@codemirror/state';
import { EditorView, Decoration, DecorationSet, ViewPlugin, ViewUpdate } from '@codemirror/view';
import { invoke } from '../../filesystem/tauriCommands';
import type { ResolvedObject } from './transclusionTypes';
import { mapToResolvedObject } from './transclusionTypes';
import { referenceContextField } from './referenceContext';
import { scanMarkers } from './shared/transclusionUtils';
import StatusWidget from './transclusionWidget';

export type { ResolvedObject, TransclusionRange } from './transclusionTypes';

/**
 * A marker's resolution. `null` records a lookup that completed and found
 * nothing, which is different from a lookup that has not happened yet.
 */
export type Resolution = ResolvedObject | null;

export const setTransclusionObjectEffect = StateEffect.define<{
  id: string;
  object: Resolution;
}>();

export const resolvedObjectsField = StateField.define<{ [id: string]: Resolution }>({
  create() {
    return {};
  },
  update(cache, tr) {
    let next = cache;
    for (const effect of tr.effects) {
      if (effect.is(setTransclusionObjectEffect)) {
        next = { ...next, [effect.value.id]: effect.value.object };
      }
    }
    return next;
  },
});

export const transclusionDecoField = StateField.define<DecorationSet>({
  // Built from the opening state, not left empty: a malformed marker is a fact
  // about the text and needs no lookup, so it is reported as soon as the
  // document is on screen.
  create(state) {
    return buildDecorations(state, {});
  },
  update(deco, tr) {
    const prevResolved = tr.startState.field(resolvedObjectsField);
    const currResolved = tr.state.field(resolvedObjectsField);
    // Execution state lives in the context field and changes without touching
    // the document, so it has to be watched explicitly — otherwise a finished
    // run leaves its spinner on screen until the next keystroke.
    const prevExecuting = tr.startState.field(referenceContextField).executing;
    const currExecuting = tr.state.field(referenceContextField).executing;

    if (!tr.docChanged && prevResolved === currResolved && prevExecuting === currExecuting) {
      return deco.map(tr.changes);
    }

    return buildDecorations(tr.state, currResolved);
  },
  provide: (f) => EditorView.decorations.from(f),
});

function buildDecorations(state: EditorState, resolved: { [id: string]: Resolution }): DecorationSet {
  const { ranges, unclosed } = scanMarkers(state.doc.toString());

  if (ranges.length === 0 && unclosed.length === 0) return Decoration.none;

  const { ydoc, executing } = state.field(referenceContextField);
  const decorations: Range<Decoration>[] = [];

  for (const range of ranges) {
    // Not looked up yet. Saying "not found" here would accuse every reference
    // in the document of being broken for as long as resolution takes.
    if (!(range.id in resolved)) continue;

    const obj = resolved[range.id];

    let status: 'sync' | 'out-of-sync' | 'not-found' | 'unclosed' = 'sync';
    let name = 'Unknown';

    if (obj) {
      name = obj.name;
      // The Yjs map is shared, so a hash one peer records is a hash everyone
      // sees; the SQLite value is the local fallback for a document opened
      // outside a room.
      const sharedHash = ydoc
        ? (ydoc.getMap('transclusion_hashes').get(range.id) as string | undefined)
        : undefined;
      const effectiveHash = sharedHash ?? obj.transclusion_hash;
      status = effectiveHash && effectiveHash === obj.content_hash ? 'sync' : 'out-of-sync';
    } else {
      status = 'not-found';
    }

    const startLine = state.doc.lineAt(range.startPos).number;
    const endLine = state.doc.lineAt(range.endPos - 1).number;

    decorations.push(
      Decoration.widget({
        widget: new StatusWidget(range.type, range.id, name, status, executing.has(range.id), obj),
        side: -1,
        block: true,
      }).range(state.doc.line(startLine).from),
    );

    for (let l = startLine; l <= endLine; l++) {
      decorations.push(Decoration.line({ class: 'cm-transclusion-line' }).range(state.doc.line(l).from));
    }
  }

  // An unterminated marker used to render as nothing at all, which read as the
  // reference having vanished. Say what is actually wrong instead.
  for (const open of unclosed) {
    const line = state.doc.lineAt(open.startPos);
    decorations.push(
      Decoration.widget({
        widget: new StatusWidget(open.type, open.id, open.id, 'unclosed', false, undefined),
        side: -1,
        block: true,
      }).range(line.from),
    );
  }

  decorations.sort((a, b) => a.from - b.from);
  return Decoration.set(decorations, true);
}

/**
 * Resolves a marker's identity to the object it names.
 *
 * A marker holds either an author-supplied `ref=` id or, in documents written
 * before that change, a UUID. The command tries them in that order so both
 * keep working without the client having to guess which form it is holding.
 */
export function resolveMarkerObject(id: string): Promise<any | null> {
  return invoke<any>('get_object_by_marker', { marker: id });
}

export const transclusionPlugin = ViewPlugin.fromClass(
  class {
    loading = new Set<string>();

    constructor(view: EditorView) {
      Promise.resolve().then(() => this.loadMissing(view));
    }

    update(update: ViewUpdate) {
      // Only a document change can introduce a marker. Rescanning on every
      // effect-bearing transaction meant a full-document regex sweep for each
      // remote cursor move in a shared room.
      if (update.docChanged) this.loadMissing(update.view);
    }

    loadMissing(view: EditorView) {
      if (!view.dom.isConnected) return;

      const resolved = view.state.field(resolvedObjectsField);
      const { ydoc } = view.state.field(referenceContextField);
      const { ranges, unclosed } = scanMarkers(view.state.doc.toString());
      const ids = new Set([...ranges.map((r) => r.id), ...unclosed.map((u) => u.id)]);

      for (const id of ids) {
        if (resolved[id] || this.loading.has(id)) continue;
        this.loading.add(id);

        const sharedHash = ydoc
          ? (ydoc.getMap('transclusion_hashes').get(id) as string | undefined)
          : undefined;

        Promise.all([
          resolveMarkerObject(id),
          sharedHash
            ? Promise.resolve(sharedHash)
            : invoke<string | null>('get_transclusion_hash', { objectUuid: id }),
        ])
          .then(([result, transclusionHash]) => {
            this.loading.delete(id);
            if (!view.dom.isConnected) return;

            // A marker naming a block that no longer exists must be recorded as
            // resolved-to-nothing. Dropping it left the reference undecorated,
            // so the one case the status bar exists for — a source that has
            // been deleted or renamed — was the case it stayed silent about.
            if (!result) {
              view.dispatch({ effects: setTransclusionObjectEffect.of({ id, object: null }) });
              return;
            }

            const obj = mapToResolvedObject(id, result);
            obj.transclusion_hash = transclusionHash || undefined;
            // A hash recovered from SQLite is worth sharing, so peers skip the
            // same round trip.
            if (transclusionHash && !sharedHash && ydoc) {
              ydoc.getMap('transclusion_hashes').set(id, transclusionHash);
            }
            view.dispatch({ effects: setTransclusionObjectEffect.of({ id, object: obj }) });
          })
          .catch((err) => {
            this.loading.delete(id);
            console.error('Failed to load transclusion:', id, err);
            if (view.dom.isConnected) {
              view.dispatch({ effects: setTransclusionObjectEffect.of({ id, object: null }) });
            }
          });
      }
    }
  },
);

export const transclusionTheme = EditorView.theme({
  '.cm-transclusion-line': {
    borderLeft: '2px solid var(--ds-accent)',
    backgroundColor: 'var(--ds-tint)',
    paddingLeft: '6px !important',
  },
  '.exec-spinner': {
    display: 'inline-block',
    width: '10px',
    height: '10px',
    border: '2px solid var(--ds-border)',
    borderTopColor: 'var(--ds-accent)',
    borderRadius: '50%',
    animation: 'exec-spin 0.6s linear infinite',
  },
  '@keyframes exec-spin': {
    '0%': { transform: 'rotate(0deg)' },
    '100%': { transform: 'rotate(360deg)' },
  },
});
