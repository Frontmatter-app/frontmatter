import { Facet } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { NativeContextMenuEntry } from '../menu/nativeContextMenu';

export interface EditorContextHit {
  view: EditorView;
  /** Document offset under the right-click. */
  pos: number;
  clientX: number;
  clientY: number;
  readOnly: boolean;
  hasSelection: boolean;
  selectionFrom: number;
  selectionTo: number;
}

export type EditorContextMenuContributor = (
  hit: EditorContextHit,
) => NativeContextMenuEntry[] | Promise<NativeContextMenuEntry[]>;

/**
 * Allows optional editor features (such as references) to contribute contextual
 * right-click menu items without coupling the shell or context menu to feature
 * modules.
 */
export const editorContextMenuFacet = Facet.define<EditorContextMenuContributor>();
