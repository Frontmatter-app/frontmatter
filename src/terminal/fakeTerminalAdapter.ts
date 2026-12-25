import type { TerminalPort } from './ports';

export class FakeTerminalAdapter implements TerminalPort {
  private nextId = 1;
  readonly spawned: Array<{ sessionId: string; cwd: string; cols: number; rows: number }> = [];
  readonly written: Array<{ sessionId: string; data: string }> = [];
  readonly resized: Array<{ sessionId: string; cols: number; rows: number }> = [];
  readonly killed: string[] = [];

  private outputHandlers = new Map<string, Set<(data: string) => void>>();
  private exitHandlers = new Map<string, Set<() => void>>();

  async spawn(options: { cwd: string; cols: number; rows: number }): Promise<string> {
    const sessionId = `fake-term-${this.nextId++}`;
    this.spawned.push({ sessionId, ...options });
    return sessionId;
  }

  async write(sessionId: string, data: string): Promise<void> {
    this.written.push({ sessionId, data });
  }

  async resize(sessionId: string, cols: number, rows: number): Promise<void> {
    this.resized.push({ sessionId, cols, rows });
  }

  async kill(sessionId: string): Promise<void> {
    this.killed.push(sessionId);
  }

  async onOutput(sessionId: string, handler: (data: string) => void): Promise<() => void> {
    let set = this.outputHandlers.get(sessionId);
    if (!set) {
      set = new Set();
      this.outputHandlers.set(sessionId, set);
    }
    set.add(handler);
    return () => {
      set?.delete(handler);
    };
  }

  async onExit(sessionId: string, handler: () => void): Promise<() => void> {
    let set = this.exitHandlers.get(sessionId);
    if (!set) {
      set = new Set();
      this.exitHandlers.set(sessionId, set);
    }
    set.add(handler);
    return () => {
      set?.delete(handler);
    };
  }

  emitOutput(sessionId: string, data: string): void {
    this.outputHandlers.get(sessionId)?.forEach((fn) => fn(data));
  }

  emitExit(sessionId: string): void {
    this.exitHandlers.get(sessionId)?.forEach((fn) => fn());
  }
}
