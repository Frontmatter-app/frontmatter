import { create } from 'zustand';

export type Stage = 'write' | 'revise' | 'draft';

const TERMINAL_HEIGHT_STORAGE_KEY = 'frontmatter_terminal_height';
const DEFAULT_TERMINAL_HEIGHT = 260;

function loadTerminalHeight(): number {
  try {
    const raw = localStorage.getItem(TERMINAL_HEIGHT_STORAGE_KEY);
    if (raw) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed >= 140 && parsed <= 800) {
        return parsed;
      }
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_TERMINAL_HEIGHT;
}

interface ChromeState {
  /** File explorer visibility. */
  leftSidebarVisible: boolean;
  /** Inspector / review panel visibility. */
  rightSidebarVisible: boolean;
  /** Integrated workspace terminal drawer visibility. */
  terminalVisible: boolean;
  /** Integrated terminal drawer height in pixels. */
  terminalHeight: number;
  /**
   * Stage the chrome has asked for. `CenterColumn` owns the authoritative
   * stage (it is persisted in the document), and clears this once applied.
   */
  requestedStage: Stage | null;

  toggleLeftSidebar: () => void;
  toggleRightSidebar: () => void;
  toggleTerminal: () => void;
  setTerminalVisible: (visible: boolean) => void;
  setTerminalHeight: (height: number) => void;
  requestStage: (stage: Stage) => void;
  clearRequestedStage: () => void;
}

/**
 * Window chrome state that both the layout and the application menu drive.
 */
export const useChromeStore = create<ChromeState>((set) => ({
  leftSidebarVisible: true,
  rightSidebarVisible: true,
  terminalVisible: false,
  terminalHeight: loadTerminalHeight(),
  requestedStage: null,

  toggleLeftSidebar: () => set((s) => ({ leftSidebarVisible: !s.leftSidebarVisible })),
  toggleRightSidebar: () => set((s) => ({ rightSidebarVisible: !s.rightSidebarVisible })),
  toggleTerminal: () => set((s) => ({ terminalVisible: !s.terminalVisible })),
  setTerminalVisible: (visible) => set({ terminalVisible: visible }),
  setTerminalHeight: (height) => {
    const clamped = Math.max(140, Math.min(800, Math.round(height)));
    try {
      localStorage.setItem(TERMINAL_HEIGHT_STORAGE_KEY, String(clamped));
    } catch {
      // ignore storage errors
    }
    set({ terminalHeight: clamped });
  },
  requestStage: (stage) => set({ requestedStage: stage }),
  clearRequestedStage: () => set({ requestedStage: null }),
}));
