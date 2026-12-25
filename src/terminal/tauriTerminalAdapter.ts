import { listen } from '@tauri-apps/api/event';
import { invoke } from '../ipc/invoke';
import type { TerminalPort } from './ports';

interface TerminalOutputEvent {
  sessionId: string;
  data: string;
}

interface TerminalExitEvent {
  sessionId: string;
}

export class TauriTerminalAdapter implements TerminalPort {
  async spawn(options: { cwd: string; cols: number; rows: number }): Promise<string> {
    return invoke('terminal_spawn', {
      cwd: options.cwd,
      cols: options.cols,
      rows: options.rows,
    });
  }

  async write(sessionId: string, data: string): Promise<void> {
    await invoke('terminal_write', { sessionId, data });
  }

  async resize(sessionId: string, cols: number, rows: number): Promise<void> {
    await invoke('terminal_resize', { sessionId, cols, rows });
  }

  async kill(sessionId: string): Promise<void> {
    await invoke('terminal_kill', { sessionId });
  }

  async onOutput(sessionId: string, handler: (data: string) => void): Promise<() => void> {
    return listen<TerminalOutputEvent>('terminal-output', (event) => {
      if (event.payload.sessionId === sessionId) {
        handler(event.payload.data);
      }
    });
  }

  async onExit(sessionId: string, handler: () => void): Promise<() => void> {
    return listen<TerminalExitEvent>('terminal-exit', (event) => {
      if (event.payload.sessionId === sessionId) {
        handler();
      }
    });
  }
}

export const tauriTerminalAdapter = new TauriTerminalAdapter();
