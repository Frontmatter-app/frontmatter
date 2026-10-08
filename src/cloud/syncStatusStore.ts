import { create } from 'zustand';

export type SyncStatusType = 'idle' | 'syncing' | 'synced' | 'error' | 'offline';

interface SyncStatusState {
  status: SyncStatusType;
  lastSyncedAt: Date | null;
  errorMessage: string | null;
  setSyncing: () => void;
  setSynced: () => void;
  setError: (msg: string) => void;
  setOffline: () => void;
  setIdle: () => void;
}

export const useSyncStatusStore = create<SyncStatusState>((set) => ({
  status: 'idle',
  lastSyncedAt: null,
  errorMessage: null,
  setSyncing: () => set({ status: 'syncing', errorMessage: null }),
  setSynced: () => set({ status: 'synced', lastSyncedAt: new Date(), errorMessage: null }),
  setError: (msg) => set({ status: 'error', errorMessage: msg }),
  setOffline: () => set({ status: 'offline', errorMessage: 'No network connection' }),
  setIdle: () => set({ status: 'idle' }),
}));
