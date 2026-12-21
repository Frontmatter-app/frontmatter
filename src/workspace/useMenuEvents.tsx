import { useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { invoke } from '../filesystem/tauriCommands';
import { showAlertDialog } from '../lib/tauriDialog';
import { registry } from '../yjs/DocumentRegistry';
import { RepoPickerModal } from '../forge/RepoPickerModal';
import { useSettingsStore } from '../settings/settingsStore';
import { showToast } from '../lib/toast';

interface UseMenuEventsProps {
  workspacePath: string | null;
  currentDocumentId: string | null;
  openExternalDocument: () => Promise<void>;
  openWorkspace: () => Promise<void>;
  openFileFromPath: (path: string) => Promise<void>;
  createDocument: (title?: string) => Promise<void>;
  refreshDirectoryTree: () => Promise<void>;
}

export function useMenuEvents({
  workspacePath,
  currentDocumentId,
  openExternalDocument,
  openWorkspace,
  openFileFromPath,
  createDocument,
  refreshDirectoryTree,
}: UseMenuEventsProps) {
  const [repoPickerOpen, setRepoPickerOpen] = useState(false);

  useEffect(() => {
    let un: (() => void) | undefined;
    listen('menu-save-as', async () => {
      if (!currentDocumentId) return;
      try {
        const saved = await registry.saveDocument(currentDocumentId);
        if (!saved) return;
        const result = await invoke<{ path: string; success: boolean } | null>('save_as_document', { id: currentDocumentId });
        if (result?.success) {
          await registry.updateDocumentPath(currentDocumentId, result.path);
          await refreshDirectoryTree();
          showToast(`Saved to ${result.path}`);
        }
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        console.error('Save As failed:', e);
        showToast(`Save As failed: ${message}`, 4000);
      }
    }).then(fn => { un = fn; });
    return () => { un?.(); };
  }, [currentDocumentId, refreshDirectoryTree]);

  const autoSave = useSettingsStore((s) => s.settings.autoSave);
  const updateSettings = useSettingsStore((s) => s.updateSettings);

  useEffect(() => {
    void invoke('set_auto_save', { enabled: autoSave }).catch(() => {});
  }, [autoSave]);

  useEffect(() => {
    let un: (() => void) | undefined;
    listen('menu-toggle-auto-save', () => {
      const next = !useSettingsStore.getState().settings.autoSave;
      updateSettings({ autoSave: next });
    }).then(fn => { un = fn; });
    return () => { un?.(); };
  }, [updateSettings]);

  useEffect(() => {
    let un: (() => void) | undefined;
    // Opens the picker rather than prompting for a URL. The URL is something
    // the user can only obtain by visiting the provider, and a private
    // repository failed opaquely because the shelled-out git had no
    // credentials.
    listen('menu-clone-repository', () => {
      setRepoPickerOpen(true);
    }).then(fn => { un = fn; });
    return () => { un?.(); };
  }, []);

  useEffect(() => {
    let un: (() => void) | undefined;
    listen('menu-new-file', async () => { await createDocument(); }).then(fn => { un = fn; });
    return () => { un?.(); };
  }, [createDocument]);

  useEffect(() => {
    let un: (() => void) | undefined;
    listen('menu-open-file', async () => { await openExternalDocument(); }).then(fn => { un = fn; });
    return () => { un?.(); };
  }, [openExternalDocument]);

  useEffect(() => {
    let un: (() => void) | undefined;
    listen('menu-open-folder', async () => { await openWorkspace(); }).then(fn => { un = fn; });
    return () => { un?.(); };
  }, [openWorkspace]);

  useEffect(() => {
    let un: (() => void) | undefined;
    listen('menu-save', () => {
      if (currentDocumentId) {
        registry.saveDocument(currentDocumentId).catch(console.error);
      }
    }).then(fn => { un = fn; });
    return () => { un?.(); };
  }, [currentDocumentId]);

  useEffect(() => {
    let un: (() => void) | undefined;
    listen('menu-export-file-markdown', async () => {
      if (!currentDocumentId) return;
      const doc = await registry.acquire(currentDocumentId);
      const markdown = doc.getText('markdown').toString();
      registry.release(currentDocumentId);
      try {
        const res = await invoke<{ path: string; success: boolean; error?: string }>('export_file_markdown', { markdown });
        if (res.success && res.path) {
          showToast(`Markdown saved to ${res.path}`);
        }
      } catch (e) {
        console.error('Markdown export failed:', e);
        showToast('Could not export Markdown.');
      }
    }).then(fn => { un = fn; });
    return () => { un?.(); };
  }, [currentDocumentId]);

  useEffect(() => {
    let un: (() => void) | undefined;
    listen('menu-export-file-pdf', async () => {
      if (!currentDocumentId) return;
      const doc = await registry.acquire(currentDocumentId);
      const md = doc.getText('markdown').toString();
      const filePath = doc.getMap('meta').get('file_path') as string | undefined;
      registry.release(currentDocumentId);
      try {
        const { prepareMarkdownForExport } = await import('../images/imageExport');
        const { dirOf } = await import('../images/imageContext');
        const { renderExportHtml } = await import('../images/renderExportHtml');
        const exportMd = await prepareMarkdownForExport(md, dirOf(filePath));
        const html = await renderExportHtml(exportMd);
        const res = await invoke<{ path: string; success: boolean; error?: string }>('export_file_pdf', { markdown: html });
        if (res.success) {
          await showAlertDialog('Export PDF', 'A preview window has opened. Use the print dialog to save as PDF. Close the window when you are done.');
        } else if (res.error) {
          await showAlertDialog('Export Failed', res.error);
        }
      } catch (e) { console.error('PDF export failed:', e); }
    }).then(fn => { un = fn; });
    return () => { un?.(); };
  }, [currentDocumentId]);

  useEffect(() => {
    let un: (() => void) | undefined;
    listen('menu-export-file-html', async () => {
      if (!currentDocumentId) return;
      const doc = await registry.acquire(currentDocumentId);
      const md = doc.getText('markdown').toString();
      const filePath = doc.getMap('meta').get('file_path') as string | undefined;
      registry.release(currentDocumentId);
      try {
        const { prepareMarkdownForExport } = await import('../images/imageExport');
        const { dirOf } = await import('../images/imageContext');
        const { renderExportHtml } = await import('../images/renderExportHtml');
        const exportMd = await prepareMarkdownForExport(md, dirOf(filePath));
        const html = await renderExportHtml(exportMd);
        const res = await invoke<{ path: string; success: boolean; error?: string }>('export_file_html', { markdown: html });
        if (res.success) {
          await showAlertDialog('Export Complete', `HTML saved to:\n${res.path}`);
        }
      } catch (e) { console.error('HTML export failed:', e); }
    }).then(fn => { un = fn; });
    return () => { un?.(); };
  }, [currentDocumentId]);

  return (
    <RepoPickerModal isOpen={repoPickerOpen} onClose={() => setRepoPickerOpen(false)} />
  );
}
