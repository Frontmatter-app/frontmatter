/**
 * Output from blocks that are still running.
 *
 * Deliberately not part of the editor's transaction state. A chunk can arrive
 * every few milliseconds, and turning each one into a CodeMirror transaction
 * would rebuild the decoration set that often. The status bar subscribes and
 * updates its own node instead, so a noisy run costs one text assignment per
 * chunk rather than a redraw of the document.
 *
 * The document itself is written once, when the run finishes — streaming into
 * a shared Yjs document would flood the room and leave partial output in
 * everyone's file.
 */
export type LiveOutputListener = (text: string) => void;

export class LiveOutput {
  private text = new Map<string, string>();
  private listeners = new Map<string, Set<LiveOutputListener>>();

  append(id: string, chunk: string): void {
    if (!chunk) return;
    const next = (this.text.get(id) ?? '') + chunk;
    this.text.set(id, next);
    this.notify(id, next);
  }

  /** Called when a run starts, so the previous run's output does not linger. */
  clear(id: string): void {
    if (!this.text.has(id)) return;
    this.text.delete(id);
    this.notify(id, '');
  }

  get(id: string): string {
    return this.text.get(id) ?? '';
  }

  subscribe(id: string, listener: LiveOutputListener): () => void {
    const forId = this.listeners.get(id) ?? new Set<LiveOutputListener>();
    forId.add(listener);
    this.listeners.set(id, forId);

    return () => {
      const current = this.listeners.get(id);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) this.listeners.delete(id);
    };
  }

  private notify(id: string, text: string): void {
    const forId = this.listeners.get(id);
    if (!forId) return;
    for (const listener of [...forId]) {
      try {
        listener(text);
      } catch (error) {
        // One bad subscriber must not stop the others, or the run.
        console.error('[liveOutput] listener failed', error);
      }
    }
  }
}

/** What the Rust side emits for each chunk of a running block's output. */
export interface OutputChunk {
  object_uuid: string;
  stream: 'stdout' | 'stderr';
  text: string;
}

export const OUTPUT_EVENT = 'execution-output';
