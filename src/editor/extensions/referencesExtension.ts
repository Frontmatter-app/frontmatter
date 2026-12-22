import type { Extension } from '@codemirror/state';
import type * as Y from 'yjs';
import { editorContextMenuFacet, type EditorContextHit } from '../contextMenuFacet';
import type { NativeContextMenuEntry } from '../../menu/nativeContextMenu';
import { showToast } from '../../lib/toast';
import { referenceConfigFacet, referenceContextField } from './referenceContext';
import { referencePickerExtension } from './referencePickerBundle';
import {
  assignBlockRefId,
  findLiveReferenceableBlockAtLine,
  isValidRefId,
} from './shared/liveReferenceScanner';
import { scanMarkers, unlinkTransclusionBlock } from './shared/transclusionUtils';
import { handleTransclusionAction, navigateToReferenceSource } from './transclusionActions';
import {
  resolvedObjectsField,
  resolveMarkerWithLiveFallback,
  transclusionMarkersField,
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

function buildReferenceContextMenuEntries(hit: EditorContextHit): NativeContextMenuEntry[] {
  const { view, pos, readOnly } = hit;
  const docText = view.state.doc.toString();
  const { ranges } = view.state.field(transclusionMarkersField, false) ?? scanMarkers(docText);
  const enclosingRef = ranges.find((r) => pos >= r.startPos && pos <= r.endPos);

  if (enclosingRef) {
    const resolvedMap = view.state.field(resolvedObjectsField, false) ?? {};
    const resolvedObj = resolvedMap[enclosingRef.id];
    const items: NativeContextMenuEntry[] = [
      !readOnly
        ? {
            id: 'cm_ref_sync',
            label: `Sync Reference (${enclosingRef.id})`,
            onSelect: () => {
              void handleTransclusionAction(view, enclosingRef.type, enclosingRef.id, enclosingRef.startPos);
            },
          }
        : null,
      {
        id: 'cm_ref_go_source',
        label: 'Go to Reference Source',
        onSelect: async () => {
          if (resolvedObj?.source_path) {
            navigateToReferenceSource(resolvedObj.source_path, resolvedObj.start_line);
            return;
          }
          const fetched = await resolveMarkerWithLiveFallback(enclosingRef.id, view);
          if (fetched?.document_path) {
            navigateToReferenceSource(fetched.document_path, fetched.start_line || 1);
          } else {
            showToast(`Source block "${enclosingRef.id}" was not found.`);
          }
        },
      },
      {
        id: 'cm_ref_copy_tag',
        label: `Copy @${enclosingRef.id}`,
        onSelect: () => {
          void navigator.clipboard
            .writeText(`@${enclosingRef.id}`)
            .then(() => showToast(`Copied @${enclosingRef.id}`))
            .catch(() => showToast('Could not copy reference.'));
        },
      },
      !readOnly
        ? {
            id: 'cm_ref_unlink',
            label: 'Unlink Reference (Keep Content)',
            onSelect: () => {
              unlinkTransclusionBlock(view, enclosingRef.startPos);
            },
          }
        : null,
    ];
    return items;
  }

  // Not inside a transclusion: check whether the right-clicked line belongs to
  // a referenceable block (Table, Math Block, Mermaid Diagram, or Image).
  const docPath = view.state.field(referenceContextField, false)?.docPath || 'current.md';
  const lineNum = view.state.doc.lineAt(pos).number;
  const block = findLiveReferenceableBlockAtLine(docText, docPath, lineNum);
  if (!block) return [];

  const kindLabel =
    block.kind === 'MathBlock'
      ? 'Math Block'
      : block.kind === 'Diagram'
        ? 'Diagram'
        : block.kind;

  if (block.refId) {
    const refId = block.refId;
    return [
      {
        id: 'cm_block_copy_ref',
        label: `Copy Reference (@${refId})`,
        onSelect: () => {
          void navigator.clipboard
            .writeText(`@${refId}`)
            .then(() => showToast(`Copied @${refId}`))
            .catch(() => showToast('Could not copy reference.'));
        },
      },
      !readOnly
        ? {
            id: 'cm_block_edit_ref',
            label: `Rename Reference ID (${refId})…`,
            onSelect: async () => {
              const { showPromptDialog } = await import('../../lib/tauriDialog');
              const next = (
                await showPromptDialog(
                  `Rename ${kindLabel} Reference`,
                  'Use letters, numbers, hyphens, underscores, or dots:',
                  refId,
                )
              )?.trim();
              if (!next || next === refId) return;
              if (!isValidRefId(next)) {
                showToast('Reference ID may only contain letters, numbers, -, _, and .');
                return;
              }
              const fresh = findLiveReferenceableBlockAtLine(
                view.state.doc.toString(),
                docPath,
                lineNum,
              );
              if (fresh && assignBlockRefId(view, fresh, next)) {
                showToast(`Reference updated to @${next}`);
              }
            },
          }
        : null,
    ];
  }

  if (readOnly) return [];

  return [
    {
      id: 'cm_block_assign_ref',
      label: `Assign Reference ID to ${kindLabel}…`,
      onSelect: async () => {
        const { showPromptDialog } = await import('../../lib/tauriDialog');
        const suggested = block.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 32);
        const next = (
          await showPromptDialog(
            `Reference ${kindLabel}`,
            'Enter a reference ID (then insert anywhere with @id):',
            suggested || `${block.kind.toLowerCase()}-1`,
          )
        )?.trim();
        if (!next) return;
        if (!isValidRefId(next)) {
          showToast('Reference ID may only contain letters, numbers, -, _, and .');
          return;
        }
        const fresh = findLiveReferenceableBlockAtLine(
          view.state.doc.toString(),
          docPath,
          lineNum,
        );
        if (fresh && assignBlockRefId(view, fresh, next)) {
          showToast(`Assigned @${next} — type @${next} to reference this ${kindLabel.toLowerCase()}.`);
        }
      },
    },
  ];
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
    referenceConfigFacet.of({ docPath, ydoc }),
    referenceContextField,
    // Order matters: markers and resolved-object cache must exist before the
    // field that decorates from them, and the async loader runs after both.
    transclusionMarkersField,
    resolvedObjectsField,
    transclusionDecoField,
    transclusionPlugin,
    transclusionTheme,
    editorContextMenuFacet.of(buildReferenceContextMenuEntries),
    ...(picker ? referencePickerExtension() : []),
  ];
}
