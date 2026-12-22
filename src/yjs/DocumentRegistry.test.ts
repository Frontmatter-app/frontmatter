import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  saveToLocalDb: vi.fn(),
  syncDraftNodesToDb: vi.fn(),
  loadDocData: vi.fn(),
  getSettings: vi.fn(),
  showToast: vi.fn(),
  fileChangedHandler: null as null | ((event: { payload: { document_id: string; content: string } }) => void),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, cb: (event: any) => void) => {
    if (name === 'file-changed') mocks.fileChangedHandler = cb;
    return () => {};
  }),
}));

vi.mock('../filesystem/tauriCommands', () => ({
  invoke: vi.fn(async () => undefined),
}));

vi.mock('../images/assetGc', () => ({
  sweepLocalAssets: vi.fn(async () => ({ trashed: [] })),
}));

vi.mock('../lib/toast', () => ({
  showToast: mocks.showToast,
}));

vi.mock('../settings/settingsStore', () => ({
  getSettings: mocks.getSettings,
}));

vi.mock('./documentSync', async () => {
  const actual = await vi.importActual<typeof import('./documentSync')>('./documentSync');
  return {
    ...actual,
    loadDocData: mocks.loadDocData,
    saveToLocalDb: mocks.saveToLocalDb,
    syncDraftNodesToDb: mocks.syncDraftNodesToDb,
  };
});

import { DocumentRegistry, useDirtyDocsStore, useSaveStatusStore } from './DocumentRegistry';

describe('DocumentRegistry saving lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.saveToLocalDb.mockReset().mockResolvedValue('saved');
    mocks.syncDraftNodesToDb.mockReset().mockResolvedValue(undefined);
    mocks.showToast.mockReset();
    mocks.getSettings.mockReturnValue({ autoSave: true, versionControl: { commitPolicy: 'explicit' } });
    mocks.loadDocData.mockResolvedValue({
      data: { id: 'doc-1', title: 'Test', stage: 'write', focus_mode: false, file_path: '/tmp/test.md' },
      parsed: { markdown: 'initial', draft: '', yjs_state: '' },
    });
    useDirtyDocsStore.setState({ dirtyDocs: new Set() });
    useSaveStatusStore.setState({ statusByDoc: {}, errorByDoc: {} });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps dirty flag and sets error status when manual save fails', async () => {
    const reg = new DocumentRegistry();
    const doc = await reg.acquire('doc-1');
    doc.getText('markdown').insert(7, ' edit');
    expect(useDirtyDocsStore.getState().dirtyDocs.has('doc-1')).toBe(true);

    mocks.saveToLocalDb.mockRejectedValueOnce(new Error('disk full'));
    const ok = await reg.saveDocument('doc-1');

    expect(ok).toBe(false);
    expect(useDirtyDocsStore.getState().dirtyDocs.has('doc-1')).toBe(true);
    expect(useSaveStatusStore.getState().statusByDoc['doc-1']).toBe('error');
    expect(useSaveStatusStore.getState().errorByDoc['doc-1']).toContain('disk full');
    expect(mocks.showToast).toHaveBeenCalled();

    reg.release('doc-1');
  });

  it('does not clear dirty flag when edits happen during an in-flight save', async () => {
    const reg = new DocumentRegistry();
    const doc = await reg.acquire('doc-1');
    doc.getText('markdown').insert(7, ' first');

    let resolveSave!: (value: string) => void;
    mocks.saveToLocalDb.mockImplementationOnce(
      () => new Promise<string>((resolve) => { resolveSave = resolve; }),
    );

    const savePromise = reg.saveDocument('doc-1');
    // User keeps typing while the save is awaiting IPC.
    await Promise.resolve();
    doc.getText('markdown').insert(doc.getText('markdown').length, ' second');

    resolveSave('initial first');
    const ok = await savePromise;

    expect(ok).toBe(true);
    expect(useDirtyDocsStore.getState().dirtyDocs.has('doc-1')).toBe(true);

    reg.release('doc-1');
  });

  it('does not clear dirty flag on autosave tick when autoSave is disabled', async () => {
    mocks.getSettings.mockReturnValue({ autoSave: false, versionControl: { commitPolicy: 'explicit' } });
    const reg = new DocumentRegistry();
    const doc = await reg.acquire('doc-1');
    doc.getText('markdown').insert(7, ' unsaved');

    await vi.advanceTimersByTimeAsync(6000);

    expect(mocks.saveToLocalDb).not.toHaveBeenCalled();
    expect(useDirtyDocsStore.getState().dirtyDocs.has('doc-1')).toBe(true);

    reg.release('doc-1');
  });

  it('ignores delayed watcher echo from an earlier save so newer edits are not overwritten', async () => {
    const reg = new DocumentRegistry();
    await Promise.resolve();
    const doc = await reg.acquire('doc-1');

    doc.getText('markdown').insert(7, ' A');
    await reg.saveDocument('doc-1');

    doc.getText('markdown').insert(9, ' B');
    await reg.saveDocument('doc-1');

    // Delayed watcher event arrives with the earlier snapshot "initial A".
    mocks.fileChangedHandler?.({ payload: { document_id: 'doc-1', content: 'initial A' } });

    expect(doc.getText('markdown').toString()).toBe('initial A B');

    reg.release('doc-1');
  });

  it('does not mark document dirty or autosave for load-annotations transactions', async () => {
    const reg = new DocumentRegistry();
    const doc = await reg.acquire('doc-1');

    doc.transact(() => {
      doc.getMap('annotations').set('ann-1', { id: 'ann-1', note: 'hydrated' });
    }, 'load-annotations');

    expect(useDirtyDocsStore.getState().dirtyDocs.has('doc-1')).toBe(false);

    await vi.advanceTimersByTimeAsync(6000);

    expect(mocks.saveToLocalDb).not.toHaveBeenCalled();

    reg.release('doc-1');
  });

  it('does not mark document dirty or autosave for external-watcher updates', async () => {
    const reg = new DocumentRegistry();
    await Promise.resolve();
    const doc = await reg.acquire('doc-1');

    mocks.fileChangedHandler?.({ payload: { document_id: 'doc-1', content: 'from disk' } });

    expect(doc.getText('markdown').toString()).toBe('from disk');
    expect(useDirtyDocsStore.getState().dirtyDocs.has('doc-1')).toBe(false);

    await vi.advanceTimersByTimeAsync(6000);

    expect(mocks.saveToLocalDb).not.toHaveBeenCalled();

    reg.release('doc-1');
  });
});
