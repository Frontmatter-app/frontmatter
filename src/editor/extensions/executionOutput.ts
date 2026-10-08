import { ViewPlugin } from '@codemirror/view';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { referenceContextField } from './referenceContext';
import { OUTPUT_EVENT, type OutputChunk } from './liveOutput';

/**
 * Feeds streamed output from Rust into this editor's live-output store.
 *
 * One listener per editor rather than one per running block: chunks carry the
 * block they belong to, and a subscription that comes and goes with each run
 * would race the first chunks of a fast one.
 */
export const executionOutputPlugin = ViewPlugin.define((view) => {
  let unlisten: UnlistenFn | null = null;
  let disposed = false;

  listen<OutputChunk>(OUTPUT_EVENT, (event) => {
    if (disposed || !view.dom.isConnected) return;
    const { object_uuid: id, text } = event.payload;
    if (!id || !text) return;
    view.state.field(referenceContextField).liveOutput.append(id, text);
  })
    .then((fn) => {
      // The editor may have been torn down while the listener was being set up.
      if (disposed) fn();
      else unlisten = fn;
    })
    .catch((error) => {
      // Without the bridge there is no streaming, but the run still completes
      // and writes its output at the end.
      console.error('[execution] could not subscribe to output', error);
    });

  return {
    destroy() {
      disposed = true;
      unlisten?.();
      unlisten = null;
    },
  };
});
