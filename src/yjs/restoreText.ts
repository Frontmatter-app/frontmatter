import * as Y from 'yjs';
import { diff_match_patch } from 'diff-match-patch';
import { invoke } from '../filesystem/tauriCommands';
import { showConfirmDialog } from '../lib/tauriDialog';

/**
 * Makes `ytext` read `next` by applying only the difference.
 *
 * Restoring a version used to be `delete(0, length)` then `insert(0, text)`.
 * That is a valid CRDT edit but a destructive one: every character is replaced,
 * so every cursor, selection, comment anchor and undo entry anchored anywhere in
 * the document is lost, even when the restored text differs in one paragraph.
 * Diffing keeps the untouched spans as the same characters.
 *
 * Call inside a `transact` so the whole change is one undo step.
 */
export function replaceTextMinimally(ytext: Y.Text, next: string): void {
  const current = ytext.toString();
  if (current === next) return;

  const dmp = new diff_match_patch();
  const diffs = dmp.diff_main(current, next);
  dmp.diff_cleanupSemantic(diffs);

  let position = 0;
  for (const [operation, text] of diffs) {
    if (operation === 0) {
      position += text.length;
    } else if (operation === -1) {
      ytext.delete(position, text.length);
    } else {
      ytext.insert(position, text);
      position += text.length;
    }
  }
}

/**
 * Saves the document as it is now, so a restore can itself be undone.
 *
 * Named, so automatic pruning spares it — see `commands/snapshots.rs`.
 *
 * @returns true when it is safe to go on. If the checkpoint could not be
 *   written the person is asked rather than told: a restore is exactly the
 *   moment the safety net matters, and silently proceeding without it would
 *   defeat the purpose.
 */
export async function checkpointBeforeRestore(
  ydoc: Y.Doc,
  documentId: string,
  label: string,
  author?: string,
): Promise<boolean> {
  try {
    const text = ydoc.getText('markdown').toString();
    await invoke('create_snapshot', {
      documentId,
      snapshot: Array.from(Y.encodeStateAsUpdate(ydoc)),
      label,
      wordCount: text.trim() ? text.trim().split(/\s+/).length : 0,
      author,
    });
    return true;
  } catch (e) {
    console.error('Failed to checkpoint before restore:', e);
    return showConfirmDialog(
      'Restore Without a Checkpoint?',
      'The current version could not be saved first, so this restore cannot be undone. Restore anyway?',
    );
  }
}
