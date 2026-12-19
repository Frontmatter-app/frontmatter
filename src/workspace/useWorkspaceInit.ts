import { useEffect } from 'react';
import { invoke } from '../filesystem/tauriCommands';

interface UseWorkspaceInitOptions {
  setWorkspacePath: (path: string | null) => void;
  setIsInitializing: (v: boolean) => void;
  fetchDocs: () => Promise<unknown>;
  openDocument: (id: string) => void;
}

export function useWorkspaceInit({
  setWorkspacePath, setIsInitializing,
  fetchDocs, openDocument,
}: UseWorkspaceInitOptions) {
  useEffect(() => {
    const init = async () => {
      try {
        const existingPath = await invoke<string | null>('get_window_workspace');
        if (existingPath) {
          setWorkspacePath(existingPath);
          setIsInitializing(false);

          const pending = await invoke<{ path: string; name: string; content: string } | null>('get_pending_import');
          if (pending) {
            const { v4: uuidv4 } = await import('uuid');
            const newId = uuidv4();
            await invoke('create_document', {
              id: newId,
              title: pending.name.replace(/\.md$/i, ''),
              content: JSON.stringify({ markdown: pending.content, draft: '' }),
              filePath: pending.path,
            });
            await fetchDocs();
            openDocument(newId);
          }
          return;
        }

        const lastWorkspace = await invoke<string | null>('get_last_workspace');
        if (!lastWorkspace) {
          // First run: do not invent a folder or a blank document. The
          // welcome screen asks the user where their writing lives.
          return;
        }

        const result = await invoke<{ path: string; is_valid: boolean } | null>('open_workspace', { path: lastWorkspace });
        if (result && result.is_valid) {
          setWorkspacePath(result.path);
        }
      } catch (e) {
        console.error('Failed to initialize workspace:', e);
      } finally {
        setIsInitializing(false);
      }
    };
    init();
    // Once, on mount. Re-opening the folder because something upstream
    // re-rendered is not a thing that should happen.
  }, []);
}
