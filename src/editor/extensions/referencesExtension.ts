import type { Extension } from '@codemirror/state';
import type * as Y from 'yjs';
import { referenceConfigFacet, referenceContextField } from './referenceContext';
import { LiveOutput } from './liveOutput';
import { executionOutputPlugin } from './executionOutput';
import { referencePickerExtension } from './referencePickerBundle';
import {
  resolvedObjectsField,
  transclusionDecoField,
  transclusionPlugin,
  transclusionTheme,
} from './transclusionRenderer';

export interface ReferencesOptions {
  /** Workspace-relative path of the open document. */
  docPath?: string;
  /** The open document, whose `transclusion_hashes` map peers share. */
  ydoc?: Y.Doc | null;
  /**
   * Whether `@` opens the insert picker.
   *
   * Rendering existing references is useful wherever a document is shown;
   * inserting new ones belongs to Write. That split used to be enforced by
   * which hook happened to import the picker, which is why the note claiming
   * `createEditor` was responsible had drifted out of date.
   */
  picker?: boolean;
}

/**
 * The reference feature: the `@` picker that inserts transclusions, and the
 * decorations that render them.
 *
 * Assembled here rather than in the editor so the feature reaches CodeMirror
 * only through the registry, and so deleting it means deleting these files and
 * one manifest line.
 */
export function referencesExtension(options: ReferencesOptions = {}): Extension[] {
  const { docPath = '', ydoc = null, picker = true } = options;

  return [
    // One store per editor, so two open documents cannot show each other's
    // in-flight output.
    referenceConfigFacet.of({ docPath, ydoc, liveOutput: new LiveOutput() }),
    referenceContextField,
    executionOutputPlugin,
    // Order matters: the resolved-object cache must exist before the field that
    // decorates from it, and the async loader runs after both.
    resolvedObjectsField,
    transclusionDecoField,
    transclusionPlugin,
    transclusionTheme,
    ...(picker ? referencePickerExtension() : []),
  ];
}
