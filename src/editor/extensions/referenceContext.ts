import { EditorState, Facet, StateEffect, StateField } from '@codemirror/state';
import type * as Y from 'yjs';
import type { PickerScope } from './referencePickerTypes';
import { LiveOutput } from './liveOutput';

/**
 * Everything the reference feature needs from the shell, held in editor state
 * rather than in module variables.
 *
 * Three module-level singletons used to carry this: the picker's document path
 * and scope, the renderer's active `Y.Doc`, and the set of executing blocks.
 * Each one made the feature single-editor-only and untestable, and each one
 * could silently go unset — the comment this replaces on `useTransclusionDocument`
 * recorded exactly that happening to the `Y.Doc`, where the shared hash map sat
 * empty because nothing ever called the setter, and the fallback path hid it.
 *
 * A facet supplies what the shell knows at editor-creation time; the field
 * seeds itself from that facet and takes runtime changes as effects.
 */
export interface ReferenceConfig {
  /** Workspace-relative path of the open document, for scope filtering. */
  docPath: string;
  /** The open document, whose `transclusion_hashes` map peers share. */
  ydoc: Y.Doc | null;
  /** Output from blocks still running, kept outside transaction state. */
  liveOutput: LiveOutput;
}

export interface ReferenceContext extends ReferenceConfig {
  /** Which slice of the workspace the `@` picker searches. */
  scope: PickerScope;
  /** Blocks with an execution in flight, so the status bar can show a spinner. */
  executing: ReadonlySet<string>;
}

const NONE_EXECUTING: ReadonlySet<string> = new Set();

export const referenceConfigFacet = Facet.define<ReferenceConfig, ReferenceConfig>({
  combine: (values) => values[0] ?? { docPath: '', ydoc: null, liveOutput: new LiveOutput() },
});

/** Document path or open document changed under a mounted editor. */
export const setReferenceConfigEffect = StateEffect.define<Partial<ReferenceConfig>>();

/** The user picked a different search scope. */
export const setPickerScopeEffect = StateEffect.define<PickerScope>();

/** A block started or finished executing. */
export const setBlockExecutingEffect = StateEffect.define<{ uuid: string; running: boolean }>();

export const referenceContextField = StateField.define<ReferenceContext>({
  create(state) {
    const config = state.facet(referenceConfigFacet);
    // The workspace, not the current file. Referencing a block from another
    // document is the point of the feature, and a document with no `ref=`
    // blocks of its own would otherwise open the picker onto an empty list.
    return { ...config, scope: 'workspace', executing: NONE_EXECUTING };
  },

  update(context, tr) {
    let next = context;

    for (const effect of tr.effects) {
      if (effect.is(setReferenceConfigEffect)) {
        next = { ...next, ...effect.value };
      } else if (effect.is(setPickerScopeEffect)) {
        next = { ...next, scope: effect.value };
      } else if (effect.is(setBlockExecutingEffect)) {
        const { uuid, running } = effect.value;
        if (running === next.executing.has(uuid)) continue;
        const executing = new Set(next.executing);
        if (running) executing.add(uuid);
        else executing.delete(uuid);
        next = { ...next, executing };
      }
    }

    return next;
  },
});

export function getReferenceContext(state: EditorState): ReferenceContext {
  return state.field(referenceContextField);
}

export function isBlockExecuting(state: EditorState, uuid: string): boolean {
  return state.field(referenceContextField).executing.has(uuid);
}
