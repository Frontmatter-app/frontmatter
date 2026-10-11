import { EditorState, Facet, StateEffect, StateField } from '@codemirror/state';
import type * as Y from 'yjs';
import type { PickerScope } from './referencePickerTypes';

/**
 * Everything the reference feature needs from the shell, held in editor state
 * rather than in module variables.
 */
export interface ReferenceConfig {
  /** Workspace-relative path of the open document, for scope filtering. */
  docPath: string;
  /** The open document, whose `transclusion_hashes` map peers share. */
  ydoc: Y.Doc | null;
}

export interface ReferenceContext extends ReferenceConfig {
  /** Which slice of the workspace the `@` picker searches. */
  scope: PickerScope;
  /** Blocks with an execution in flight (retained for backward compatibility). */
  executing: ReadonlySet<string>;
}

const NONE_EXECUTING: ReadonlySet<string> = new Set();

export const referenceConfigFacet = Facet.define<ReferenceConfig, ReferenceConfig>({
  combine: (values) => values[0] ?? { docPath: '', ydoc: null },
});

/** Document path or open document changed under a mounted editor. */
export const setReferenceConfigEffect = StateEffect.define<Partial<ReferenceConfig>>();

/** The user picked a different search scope. */
export const setPickerScopeEffect = StateEffect.define<PickerScope>();

/** A block started or finished executing (no-op retained for backwards compatibility). */
export const setBlockExecutingEffect = StateEffect.define<{ uuid: string; running: boolean }>();

export const referenceContextField = StateField.define<ReferenceContext>({
  create(state) {
    const config = state.facet(referenceConfigFacet);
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
