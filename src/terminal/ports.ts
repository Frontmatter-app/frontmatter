export interface TerminalPort {
  spawn(options: { cwd: string; cols: number; rows: number }): Promise<string>;
  write(sessionId: string, data: string): Promise<void>;
  resize(sessionId: string, cols: number, rows: number): Promise<void>;
  kill(sessionId: string): Promise<void>;
  onOutput(sessionId: string, handler: (data: string) => void): Promise<() => void>;
  onExit(sessionId: string, handler: () => void): Promise<() => void>;
}
