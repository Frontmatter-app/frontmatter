import { useEffect } from 'react';
import { listen } from '@tauri-apps/api/event';
import { useGitStore } from './gitStore';
import { checkRemote, refreshGit } from './gitController';

/** Coalesces the bursts of file events a single save produces. */
const STATUS_DEBOUNCE_MS = 500;

/**
 * How often to ask the remote whether it has moved on. This runs `git fetch`,
 * so it is deliberately rare and deliberately separate from reading status —
 * the two used to be one call, which put a network round trip on the path of
 * every workspace change and every commit.
 */
const REMOTE_POLL_MS = 5 * 60 * 1000;

/**
 * Keeps `useGitStore` in step with the repository behind the open workspace.
 *
 * Mount this exactly once, high in the tree. It used to live inside the Version
 * Control panel, which meant nothing listened for changes while that section was
 * collapsed — and the right-hand history, which reads the same store, went stale
 * after a commit made anywhere else.
 */
export function useGitSync(workspacePath: string | null): void {
  useEffect(() => {
    const store = useGitStore.getState();
    // Whatever was read from the previous workspace is not about this one.
    store.reset();
    store.setWorkspacePath(workspacePath);
    if (!workspacePath) return;

    void refreshGit();

    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { void refreshGit({ light: true }); }, STATUS_DEBOUNCE_MS);
    };

    let disposed = false;
    const unlisteners: Array<() => void> = [];
    const track = (promise: Promise<() => void>) => {
      promise.then(fn => { if (disposed) fn(); else unlisteners.push(fn); }).catch(() => {});
    };

    // `file-changed` only fires for files the workspace database already knows
    // about, so new, untracked, and non-markdown files never moved the status.
    // `workspace-reconciled` covers everything structural.
    track(listen('file-changed', schedule));
    track(listen('workspace-reconciled', schedule));

    // A commit made in a terminal changes HEAD without touching a watched file.
    // Coming back to the window is the moment someone would look for it.
    window.addEventListener('focus', schedule);

    const remoteTimer = setInterval(() => { void checkRemote(); }, REMOTE_POLL_MS);

    return () => {
      disposed = true;
      unlisteners.forEach(fn => fn());
      window.removeEventListener('focus', schedule);
      if (timer) clearTimeout(timer);
      clearInterval(remoteTimer);
    };
  }, [workspacePath]);
}
