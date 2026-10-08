import { describe, expect, it, vi } from 'vitest';
import { LiveOutput } from './liveOutput';

describe('LiveOutput', () => {
  it('starts empty for any block', () => {
    expect(new LiveOutput().get('block-1')).toBe('');
  });

  it('accumulates chunks in arrival order', () => {
    const live = new LiveOutput();

    live.append('block-1', 'one ');
    live.append('block-1', 'two ');
    live.append('block-1', 'three');

    expect(live.get('block-1')).toBe('one two three');
  });

  it('keeps blocks separate', () => {
    const live = new LiveOutput();

    live.append('block-1', 'mine');
    live.append('block-2', 'yours');

    expect(live.get('block-1')).toBe('mine');
    expect(live.get('block-2')).toBe('yours');
  });

  it('notifies a subscriber with the whole text so far', () => {
    const live = new LiveOutput();
    const seen: string[] = [];
    live.subscribe('block-1', (text) => seen.push(text));

    live.append('block-1', 'a');
    live.append('block-1', 'b');

    expect(seen).toEqual(['a', 'ab']);
  });

  it('does not notify a subscriber about another block', () => {
    const live = new LiveOutput();
    const listener = vi.fn();
    live.subscribe('block-1', listener);

    live.append('block-2', 'not yours');

    expect(listener).not.toHaveBeenCalled();
  });

  it('stops notifying once unsubscribed', () => {
    const live = new LiveOutput();
    const listener = vi.fn();
    const unsubscribe = live.subscribe('block-1', listener);

    live.append('block-1', 'first');
    unsubscribe();
    live.append('block-1', 'second');

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('supports several subscribers on one block', () => {
    const live = new LiveOutput();
    const a = vi.fn();
    const b = vi.fn();
    live.subscribe('block-1', a);
    live.subscribe('block-1', b);

    live.append('block-1', 'x');

    expect(a).toHaveBeenCalledWith('x');
    expect(b).toHaveBeenCalledWith('x');
  });

  it('clears a block and tells its subscribers', () => {
    // A re-run must not appear to continue the previous run's output.
    const live = new LiveOutput();
    const listener = vi.fn();
    live.append('block-1', 'stale');
    live.subscribe('block-1', listener);

    live.clear('block-1');

    expect(live.get('block-1')).toBe('');
    expect(listener).toHaveBeenCalledWith('');
  });

  it('ignores a clear for a block with nothing recorded', () => {
    const live = new LiveOutput();
    const listener = vi.fn();
    live.subscribe('block-1', listener);

    live.clear('block-1');

    expect(listener).not.toHaveBeenCalled();
  });

  it('ignores empty chunks rather than waking subscribers', () => {
    const live = new LiveOutput();
    const listener = vi.fn();
    live.subscribe('block-1', listener);

    live.append('block-1', '');

    expect(listener).not.toHaveBeenCalled();
  });

  it('keeps delivering when one subscriber throws', () => {
    // A broken listener must not take the run down with it.
    const live = new LiveOutput();
    const healthy = vi.fn();
    live.subscribe('block-1', () => {
      throw new Error('bad listener');
    });
    live.subscribe('block-1', healthy);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(() => live.append('block-1', 'x')).not.toThrow();
    expect(healthy).toHaveBeenCalledWith('x');

    consoleError.mockRestore();
  });

  it('tolerates a subscriber unsubscribing while being notified', () => {
    const live = new LiveOutput();
    const later = vi.fn();
    const unsubscribe = live.subscribe('block-1', () => unsubscribe());
    live.subscribe('block-1', later);

    expect(() => live.append('block-1', 'x')).not.toThrow();
    expect(later).toHaveBeenCalledWith('x');
  });
});
