import { ViewPlugin, ViewUpdate, EditorView } from '@codemirror/view';
import { invoke } from '../../filesystem/tauriCommands';
import type { ObjectSearchResult } from '../../types';
import { executeBlockAndGetOutput } from './transclusionExecution';
import { referencePickerField, setReferencePickerStateEffect, dismissPicker } from './referencePickerCore';
import type { PickerAction, PickerScope } from './referencePickerTypes';
import { referenceContextField } from './referenceContext';
import { buildRefContent, buildExecContent, markerIdFor } from './shared/transclusionUtils';
import { setTransclusionObjectEffect, resolveMarkerObject } from './transclusionRenderer';
import { mapToResolvedObject } from './transclusionTypes';

/** Keystrokes land faster than a workspace query returns; wait for a pause. */
const SEARCH_DEBOUNCE_MS = 120;

export async function searchReferences(
  query: string,
  scope: PickerScope,
  docPath: string,
): Promise<ObjectSearchResult[]> {
  // Scope is applied in SQL rather than here: the query is capped at 50 rows,
  // so filtering afterwards could discard every row and leave a "This file"
  // search empty while matches sat just past the cut.
  return invoke<ObjectSearchResult[]>('search_objects', { query, scope, docPath });
}

export const referencePickerSearchPlugin = ViewPlugin.fromClass(
  class {
    private timer: ReturnType<typeof setTimeout> | null = null;
    /** Bumped per request so a slow response cannot overwrite a newer one. */
    private generation = 0;

    update(update: ViewUpdate) {
      const prev = update.startState.field(referencePickerField);
      const curr = update.state.field(referencePickerField);

      if (!curr.active) {
        this.cancel();
        return;
      }

      const { scope, docPath } = update.state.field(referenceContextField);
      const scopeChanged = scope !== update.startState.field(referenceContextField).scope;

      // Changing scope re-asks the backend rather than re-filtering what is
      // already loaded. The client used to narrow results itself by comparing
      // document paths, which disagreed with how they are stored, so "This
      // file" silently matched nothing.
      const queryChanged = curr.loading && (curr.query !== prev.query || !prev.active);
      if (!scopeChanged && !queryChanged) return;

      this.cancel();
      const generation = ++this.generation;
      const { query } = curr;

      this.timer = setTimeout(() => {
        this.timer = null;
        this.run(update.view, generation, query, scope, docPath);
      }, SEARCH_DEBOUNCE_MS);
    }

    private async run(
      view: EditorView,
      generation: number,
      query: string,
      scope: PickerScope,
      docPath: string,
    ) {
      try {
        const results = await searchReferences(query, scope, docPath);
        if (generation !== this.generation || !view.dom.isConnected) return;

        const latest = view.state.field(referencePickerField);
        if (!latest.active || latest.query !== query) return;

        view.dispatch({
          effects: setReferencePickerStateEffect.of({
            items: results,
            loading: false,
            error: null,
          }),
        });
      } catch (e: any) {
        if (generation !== this.generation || !view.dom.isConnected) return;
        // Silent failure here read as "nothing matches", which is a different
        // and much more misleading statement than "the search did not run".
        view.dispatch({
          effects: setReferencePickerStateEffect.of({
            loading: false,
            items: [],
            error: typeof e === 'string' ? e : e?.message || 'Search failed',
          }),
        });
      }
    }

    private cancel() {
      if (this.timer !== null) {
        clearTimeout(this.timer);
        this.timer = null;
      }
      this.generation++;
    }

    destroy() {
      this.cancel();
    }
  },
);

export async function selectItem(
  view: EditorView,
  result: ObjectSearchResult,
  action: PickerAction,
) {
  const picker = view.state.field(referencePickerField);
  dismissPicker(view);

  const id = result.ref_id || result.uuid;

  try {
    const wsObj = await resolveMarkerObject(id);
    if (!wsObj) {
      await invoke('show_alert_dialog', {
        title: 'Reference Not Found',
        description: `"${result.ref_id || result.name}" could not be resolved. The workspace index may be out of date.`,
      });
      return;
    }

    const markerId = markerIdFor(wsObj) || id;
    let content: string;

    if (action === 'ref') {
      content = buildRefContent(wsObj);
    } else {
      const outputText = await executeBlockAndGetOutput(view, markerId, wsObj);
      if (outputText === null) return;
      content = buildExecContent(markerId, outputText);
    }

    if (!view.dom.isConnected) return;

    const hash = wsObj.content_hash || '';
    const { ydoc } = view.state.field(referenceContextField);
    invoke('set_transclusion_hash', { objectUuid: markerId, hash }).catch(() => {});
    if (ydoc) ydoc.getMap('transclusion_hashes').set(markerId, hash);

    view.dispatch({
      changes: { from: picker.from, to: picker.to, insert: content },
      effects: setTransclusionObjectEffect.of({
        id: markerId,
        object: mapToResolvedObject(markerId, wsObj),
      }),
    });
  } catch (e: any) {
    await invoke('show_alert_dialog', {
      title: 'Could Not Insert Reference',
      description: typeof e === 'string' ? e : e?.message || String(e),
    }).catch(() => {});
  }
}
