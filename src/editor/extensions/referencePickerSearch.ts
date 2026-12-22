import { Transaction } from '@codemirror/state';
import { ViewPlugin, ViewUpdate, EditorView } from '@codemirror/view';
import { invoke } from '../../filesystem/tauriCommands';
import type { ObjectSearchResult } from '../../types';
import { referencePickerField, setReferencePickerStateEffect, dismissPicker } from './referencePickerCore';
import type { PickerAction, PickerScope } from './referencePickerTypes';
import { referenceContextField } from './referenceContext';
import { buildRefBlock, buildRefContent, markerIdFor } from './shared/transclusionUtils';
import {
  scanLiveReferenceBlocks,
  toSearchResult,
} from './shared/liveReferenceScanner';
import {
  setTransclusionObjectEffect,
  resolveMarkerWithLiveFallback,
} from './transclusionRenderer';
import { mapToResolvedObject } from './transclusionTypes';
import { registry } from '../../yjs/DocumentRegistry';

/** Keystrokes land faster than a workspace query returns; wait for a pause. */
const SEARCH_DEBOUNCE_MS = 120;

export function isReferenceableObject(item: ObjectSearchResult): boolean {
  if (!item) return false;
  const rawType =
    typeof item.object_type === 'string'
      ? item.object_type
      : (item.object_type as any)?.type || '';
  const lower = rawType.toLowerCase();

  // The reference picker is purely for transcludable content blocks (tables, diagrams, math, images).
  // Code execution blocks, command outputs, and headings are excluded.
  if (
    lower.includes('code') ||
    lower.includes('output') ||
    lower.includes('exec') ||
    lower.includes('heading')
  ) {
    return false;
  }

  // Any item carrying an executable programming language is a code block
  if (item.language && item.language !== 'text') {
    return false;
  }

  if (item.name && item.name.toLowerCase().startsWith('code block')) {
    return false;
  }

  return true;
}

function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

function pathsReferToSameFile(a: string, b: string): boolean {
  if (!a || !b) return a === b;
  const na = normalizePath(a);
  const nb = normalizePath(b);
  return na === nb || na.endsWith(`/${nb}`) || nb.endsWith(`/${na}`);
}

function parentFolder(p: string): string {
  const norm = normalizePath(p);
  const idx = norm.lastIndexOf('/');
  return idx >= 0 ? norm.slice(0, idx) : '';
}

function matchesScope(candidateDocPath: string, scope: PickerScope, currentDocPath: string): boolean {
  if (!currentDocPath || scope === 'workspace') return true;
  if (scope === 'file') return pathsReferToSameFile(candidateDocPath, currentDocPath);
  if (scope === 'folder') {
    if (pathsReferToSameFile(candidateDocPath, currentDocPath)) return true;
    const curParent = parentFolder(currentDocPath);
    const candParent = parentFolder(candidateDocPath);
    if (!curParent) return candParent === '';
    return (
      candParent === curParent ||
      candParent.endsWith(`/${curParent}`) ||
      curParent.endsWith(`/${candParent}`)
    );
  }
  return true;
}

function matchesQuery(item: ObjectSearchResult, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    (item.ref_id ?? '').toLowerCase().includes(q) ||
    (item.name ?? '').toLowerCase().includes(q) ||
    (item.document_path ?? '').toLowerCase().includes(q)
  );
}

function rankResult(item: ObjectSearchResult, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const ref = (item.ref_id ?? '').toLowerCase();
  if (ref === q) return 0;
  if (ref.startsWith(q)) return 1;
  return 2;
}

function collectLiveResults(
  query: string,
  scope: PickerScope,
  docPath: string,
  activeMarkdown?: string,
): { liveItems: ObjectSearchResult[]; liveDocPaths: string[] } {
  const sources: Array<{ path: string; markdown: string }> = [];
  if (activeMarkdown !== undefined) {
    sources.push({ path: docPath || 'current.md', markdown: activeMarkdown });
  }

  for (const openDoc of registry.getOpenDocuments()) {
    const openPath = openDoc.filePath || `__cloud__/${openDoc.documentId}.md`;
    if (activeMarkdown !== undefined && docPath && pathsReferToSameFile(openPath, docPath)) {
      continue;
    }
    sources.push({ path: openPath, markdown: openDoc.markdown });
  }

  const liveItems: ObjectSearchResult[] = [];
  const liveDocPaths = sources.map((s) => s.path);

  for (const src of sources) {
    if (!matchesScope(src.path, scope, docPath)) continue;
    for (const block of scanLiveReferenceBlocks(src.markdown, src.path)) {
      const item = toSearchResult(block);
      if (item && isReferenceableObject(item) && matchesQuery(item, query)) {
        liveItems.push(item);
      }
    }
  }

  return { liveItems, liveDocPaths };
}

export async function searchReferences(
  query: string,
  scope: PickerScope,
  docPath: string,
  activeMarkdown?: string,
): Promise<ObjectSearchResult[]> {
  let backendFiltered: ObjectSearchResult[] = [];
  let backendError: unknown = null;
  try {
    const results = await invoke<ObjectSearchResult[]>('search_objects', { query, scope, docPath });
    backendFiltered = (results || []).filter(isReferenceableObject);
  } catch (err) {
    backendError = err;
  }

  const { liveItems, liveDocPaths } = collectLiveResults(query, scope, docPath, activeMarkdown);
  if (backendError && liveItems.length === 0) {
    throw backendError;
  }
  if (liveItems.length === 0) {
    return backendFiltered;
  }

  // Live open-buffer blocks supersede stale SQLite rows from the same open file
  // or with the same `ref_id`, so newly typed or renamed `{ref="..."}` blocks
  // appear immediately before autosave runs.
  const seenRefs = new Set<string>();
  const merged: ObjectSearchResult[] = [];

  for (const item of liveItems) {
    if (item.ref_id && seenRefs.has(item.ref_id)) continue;
    if (item.ref_id) seenRefs.add(item.ref_id);
    merged.push(item);
  }

  for (const item of backendFiltered) {
    if (item.ref_id && seenRefs.has(item.ref_id)) continue;
    const fromOpenBuffer = liveDocPaths.some((lp) => pathsReferToSameFile(lp, item.document_path));
    if (fromOpenBuffer && activeMarkdown !== undefined) {
      // That file was already scanned live; if a ref wasn't in `liveItems`, it
      // was removed or renamed in the unsaved buffer.
      continue;
    }
    if (item.ref_id) seenRefs.add(item.ref_id);
    merged.push(item);
  }

  merged.sort((a, b) => rankResult(a, query) - rankResult(b, query));
  return merged;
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
        const activeMarkdown = view.state.doc.toString();
        const results = await searchReferences(query, scope, docPath, activeMarkdown);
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
  _action: PickerAction,
) {
  const picker = view.state.field(referencePickerField);
  dismissPicker(view);

  const id = result.ref_id || result.uuid;

  try {
    const wsObj = await resolveMarkerWithLiveFallback(id, view);
    if (!wsObj) {
      await invoke('show_alert_dialog', {
        title: 'Reference Not Found',
        description: `"${result.ref_id || result.name}" could not be resolved. The workspace index may be out of date.`,
      });
      return;
    }

    const markerId = markerIdFor(wsObj) || id;
    if (!view.dom.isConnected) return;

    const line = view.state.doc.lineAt(picker.from);
    const aloneOnLine = line.from === picker.from && line.to === picker.to;
    const content = aloneOnLine ? `${buildRefBlock(wsObj)}\n` : buildRefContent(wsObj);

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
      annotations: Transaction.userEvent.of('input'),
    });
  } catch (e: any) {
    await invoke('show_alert_dialog', {
      title: 'Could Not Insert Reference',
      description: typeof e === 'string' ? e : e?.message || String(e),
    }).catch(() => {});
  }
}
