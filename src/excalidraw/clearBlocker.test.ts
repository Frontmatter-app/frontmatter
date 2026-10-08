/**
 * Reverting a shared canvas.
 *
 * `clearSceneState` is a CRDT operation on maps every peer is attached to, so
 * "revert" reaches all of them. With one person it looks like undo; with three
 * it deletes two people's drawing. This is the guard that tells them apart, and
 * it is a pure function precisely so it can be tested without a canvas.
 */
import { describe, expect, it } from 'vitest';
import { clearBlocker } from './sceneGuards';

describe('clearBlocker', () => {
  it('allows reverting when you are alone', () => {
    expect(clearBlocker(0)).toBeNull();
  });

  it('refuses when somebody else is drawing', () => {
    expect(clearBlocker(1)).toMatch(/somebody else/i);
    expect(clearBlocker(1)).toMatch(/their work/i);
  });

  it('counts the people it is protecting', () => {
    expect(clearBlocker(3)).toMatch(/3 other people/);
  });

  it('refuses rather than asking', () => {
    // There is no version of "yes, delete my co-authors' work" worth offering
    // behind a button labelled Revert, so this returns a reason and never a
    // confirmation prompt.
    expect(clearBlocker(2)).not.toMatch(/\?$/);
  });
});
