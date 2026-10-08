import { EditorView } from '@codemirror/view';
import { invoke } from '../../filesystem/tauriCommands';
import { setTransclusionObjectEffect, resolveMarkerObject } from './transclusionRenderer';
import { referenceContextField } from './referenceContext';
import { executeBlockAndGetOutput } from './transclusionExecution';
import {
  buildRefContent,
  buildExecContent,
  replaceTransclusionBlock,
  type TransclusionType,
} from './shared/transclusionUtils';
import { mapToResolvedObject } from './transclusionTypes';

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
) {
  try {
    const wsObj = await resolveMarkerObject(id);
    if (!wsObj) {
      await report(
        'Source Not Found',
        `No block with reference "${id}" exists in this workspace. It may have been renamed or its \`ref\` attribute removed.`,
      );
      return;
    }

    let content: string;
    if (type === 'ref') {
      content = buildRefContent(wsObj);
    } else {
      const outputText = await executeBlockAndGetOutput(view, id, wsObj);
      if (outputText === null) return;
      content = buildExecContent(id, outputText);
    }

    if (!replaceTransclusionBlock(view, type, id, content)) {
      await report(
        'Could Not Update Reference',
        `The <!-- ${type}: ${id} --> block is missing its closing marker, so there is no region to replace.`,
      );
      return;
    }

    recordTransclusionHash(view, id, wsObj.content_hash || '');
    view.dispatch({
      effects: setTransclusionObjectEffect.of({ id, object: mapToResolvedObject(id, wsObj) }),
    });
  } catch (e: any) {
    await report('Reference Action Failed', typeof e === 'string' ? e : e?.message || String(e));
  }
}
