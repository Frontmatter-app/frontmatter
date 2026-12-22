import { EditorView } from '@codemirror/view';
import { invoke } from '../../filesystem/tauriCommands';
import { setTransclusionObjectEffect, resolveMarkerWithLiveFallback } from './transclusionRenderer';
import { referenceContextField } from './referenceContext';
import {
  buildRefBlock,
  replaceTransclusionBlock,
  type TransclusionType,
} from './shared/transclusionUtils';
import { mapToResolvedObject } from './transclusionTypes';
import { showToast } from '../../lib/toast';

async function report(title: string, description: string) {
  try {
    await invoke('show_alert_dialog', { title, description });
  } catch {
    // The dialog is the message; if even that fails there is nowhere to say so.
    console.error(`${title}: ${description}`);
  }
}

/**
 * Records a transclusion hash locally and, when the document is shared, for
 * every peer.
 *
 * The `Y.Doc` used to arrive as an optional parameter that the status bar's
 * button never passed, so a sync recorded in SQLite never reached the shared
 * map and collaborators went on seeing "out of sync" indefinitely. Reading it
 * from editor state removes the opportunity to forget.
 */
function recordTransclusionHash(view: EditorView, id: string, hash: string) {
  invoke('set_transclusion_hash', { objectUuid: id, hash }).catch(() => {});
  const { ydoc } = view.state.field(referenceContextField);
  if (ydoc) ydoc.getMap('transclusion_hashes').set(id, hash);
}

export async function handleTransclusionAction(
  view: EditorView,
  type: TransclusionType,
  id: string,
  targetStartPos?: number,
) {
  if (view.state.readOnly) {
    showToast('Document is read-only.');
    return;
  }

  try {
    const wsObj = await resolveMarkerWithLiveFallback(id, view);
    if (!wsObj) {
      await report(
        'Source Not Found',
        `No block with reference "${id}" exists in this workspace. It may have been renamed or its \`ref\` attribute removed.`,
      );
      return;
    }

    const content = buildRefBlock(wsObj);

    // Sync every instance of `(type, id)` in the document (or the targeted block)
    // without adding outer blank lines, so repeated syncs keep clean spacing.
    if (!replaceTransclusionBlock(view, type, id, content, targetStartPos)) {
      await report(
        'Could Not Update Reference',
        `The <!-- ${type}: ${id} --> block is missing its closing marker, so there is no region to replace.`,
      );
      return;
    }

    const hash = wsObj.content_hash || '';
    recordTransclusionHash(view, id, hash);
    const resolvedObj = mapToResolvedObject(id, wsObj);
    resolvedObj.transclusion_hash = hash;
    view.dispatch({
      effects: setTransclusionObjectEffect.of({ id, object: resolvedObj }),
    });
  } catch (e: any) {
    await report('Reference Action Failed', typeof e === 'string' ? e : e?.message || String(e));
  }
}

export function navigateToReferenceSource(sourcePath: string, startLine: number): void {
  if (!sourcePath || typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent('workspace-navigate-to-source', {
      detail: { documentPath: sourcePath, startLine: Math.max(1, startLine || 1) },
    }),
  );
}
