/**
 * Opening the drawing that belongs to the document on screen.
 *
 * Everything here fails soft, in the same way and for the same reason as
 * `useDocumentRoom`: no repository, no remote, no provider connected, no sync
 * server. Each leaves the canvas exactly as usable as it was, and alone. A
 * drawing is a file first and a shared session second.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { resolveDocumentBinding } from '../forge/documentBinding';
import { resolveRepositoryContext } from '../forge/workspaceRepository';
import { forgeFor } from '../forge/useForgeConnection';
import { isConnected } from '../forge/tokenStore';
import {
  listDrawings,
  openDrawing,
  releaseDrawing,
  type DrawingHandle,
} from './drawingRegistry';

export type DrawingSessionStatus =
  | 'idle'
  | 'opening'
  | 'ready'
  /** The document has no repository, so a drawing has nowhere to live. */
  | 'unbound'
  | 'failed';

export interface DrawingSession {
  status: DrawingSessionStatus;
  handle: DrawingHandle | null;
  /** Every drawing beside this document, for the picker. */
  drawings: Array<{ slug: string; path: string }>;
  error: string | null;
  refreshList: () => void;
}

export function useDrawingSession(options: {
  enabled: boolean;
  workspacePath: string | null;
  /** Absolute path of the document the drawing belongs to. */
  filePath: string | null | undefined;
  slug: string | null;
}): DrawingSession {
  const { enabled, workspacePath, filePath, slug } = options;

  const [status, setStatus] = useState<DrawingSessionStatus>('idle');
  const [handle, setHandle] = useState<DrawingHandle | null>(null);
  const [drawings, setDrawings] = useState<Array<{ slug: string; path: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [listToken, setListToken] = useState(0);

  const refreshList = useCallback(() => setListToken((n) => n + 1), []);

  // The modal closes and reopens on a different document while these awaits are
  // in flight; that is the ordinary case, not the rare one.
  const generation = useRef(0);

  useEffect(() => {
    const mine = ++generation.current;
    const stale = () => generation.current !== mine;

    setHandle(null);
    setError(null);

    if (!enabled || !slug || !filePath || !workspacePath) {
      setStatus('idle');
      return;
    }

    let openedKey: string | null = null;

    void (async () => {
      setStatus('opening');

      const repository = await resolveRepositoryContext(workspacePath);
      if (stale()) return;

      const binding = resolveDocumentBinding(repository, filePath);
      if (binding.status !== 'bound') {
        if (!stale()) setStatus('unbound');
        return;
      }

      if (!(await isConnected(binding.forge.kind))) {
        if (!stale()) setStatus('unbound');
        return;
      }

      let forge;
      try {
        forge = forgeFor(binding.forge.kind);
      } catch {
        if (!stale()) setStatus('unbound');
        return;
      }

      try {
        const opened = await openDrawing({
          forge,
          forgeKind: binding.forge.kind,
          host: binding.forge.host,
          repo: binding.target.repo,
          branch: binding.target.branch,
          documentPath: binding.target.path,
          slug,
        });

        if (stale()) {
          releaseDrawing(opened.key);
          return;
        }

        openedKey = opened.key;
        setHandle(opened);
        setStatus('ready');

        const found = await listDrawings(
          forge,
          binding.target.repo,
          binding.target.branch,
          binding.target.path,
        );
        if (!stale()) setDrawings(found);
      } catch (cause) {
        if (stale()) return;
        setStatus('failed');
        setError(cause instanceof Error ? cause.message : 'Could not open this drawing.');
      }
    })();

    return () => {
      generation.current++;
      if (openedKey) releaseDrawing(openedKey);
    };
  }, [enabled, workspacePath, filePath, slug, listToken]);

  return { status, handle, drawings, error, refreshList };
}
