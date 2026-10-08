/**
 * Rules about a canvas that several people share.
 *
 * A leaf module on purpose. Everything else in this directory reaches
 * `@excalidraw/excalidraw`, which drags in a JSON module that Node refuses to
 * load without an import attribute — which is the whole reason this directory
 * had no tests for so long. Decisions worth testing live here, where nothing
 * has to be mocked to reach them.
 */

/**
 * Why the shared scene must not be cleared, or null when it may be.
 *
 * `clearSceneState` empties `Y.Map`s that every peer is attached to, so it is
 * not undo — it is a deletion that reaches all of them. With one person at the
 * canvas it looks like reverting your own work; with three it destroys two
 * people's. Revert used to call it unconditionally.
 *
 * This refuses rather than confirming. There is no version of "yes, delete my
 * co-authors' work" worth offering behind a button labelled Revert, and
 * somebody who genuinely wants an empty canvas can select and delete.
 */
export function clearBlocker(peerCount: number): string | null {
  if (peerCount <= 0) return null;
  return peerCount === 1
    ? 'Somebody else is drawing here. Reverting would delete their work too.'
    : `${peerCount} other people are drawing here. Reverting would delete their work too.`;
}
