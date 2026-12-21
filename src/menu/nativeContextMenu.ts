import { listen } from '@tauri-apps/api/event';
import { invoke } from '../filesystem/tauriCommands';
import type { ContextMenuItemDef } from '../ipc/generated';

export interface NativeContextMenuItem {
  id?: string;
  label?: string;
  enabled?: boolean;
  checked?: boolean;
  isSeparator?: boolean;
  accelerator?: string;
  subitems?: NativeContextMenuItem[];
  onSelect?: () => void | Promise<void>;
  danger?: boolean;
}

export type NativeContextMenuEntry =
  | NativeContextMenuItem
  | { id?: string; divider: true; isSeparator?: true }
  | null
  | undefined
  | false;

const actionHandlers = new Map<string, () => void | Promise<void>>();
let listenerInitialized = false;

function ensureListener() {
  if (listenerInitialized) return;
  listenerInitialized = true;
  listen<string>('context-menu-action', (event) => {
    const actionId = event.payload;
    const handler = actionHandlers.get(actionId);
    // Clear after dispatch so old menu closures cannot accumulate.
    actionHandlers.clear();
    if (handler) {
      try {
        void handler();
      } catch (err) {
        console.error(`[NativeContextMenu] Error executing handler for ${actionId}:`, err);
      }
    }
  }).catch((err) => {
    console.error('[NativeContextMenu] Failed to attach listener:', err);
  });
}

function convertEntries(
  entries: NativeContextMenuEntry[],
  prefix: string,
): ContextMenuItemDef[] {
  const result: ContextMenuItemDef[] = [];

  entries.forEach((entry, idx) => {
    if (!entry) return;

    if ('divider' in entry && entry.divider) {
      result.push({
        id: `${prefix}_sep_${idx}`,
        label: '',
        is_separator: true,
      });
      return;
    }

    const item = entry as NativeContextMenuItem;
    if (item.isSeparator) {
      result.push({
        id: item.id || `${prefix}_sep_${idx}`,
        label: '',
        is_separator: true,
      });
      return;
    }

    const itemId = item.id || `${prefix}_item_${idx}_${Math.random().toString(36).slice(2, 7)}`;

    if (item.onSelect) {
      actionHandlers.set(itemId, item.onSelect);
    }

    const def: ContextMenuItemDef = {
      id: itemId,
      label: item.label || '',
      enabled: item.enabled ?? true,
      checked: item.checked,
      accelerator: item.accelerator,
      is_separator: false,
    };

    if (item.subitems && item.subitems.length > 0) {
      def.subitems = convertEntries(item.subitems, `${itemId}_sub`);
    }

    result.push(def);
  });

  return result;
}

/**
 * Spawns a genuine OS-level popup menu at the cursor coordinates or specified position.
 */
export async function showNativeContextMenu(
  entries: NativeContextMenuEntry[],
  position?: { x: number; y: number } | null,
): Promise<void> {
  ensureListener();

  // Drop handlers from any previously opened (e.g. dismissed) menu session.
  actionHandlers.clear();
  const sessionPrefix = `cm_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const items = convertEntries(entries, sessionPrefix);

  if (items.length === 0) return;

  try {
    await invoke('show_context_menu', {
      items,
      x: position ? Math.round(position.x) : null,
      y: position ? Math.round(position.y) : null,
    });
  } catch (error) {
    console.error('[NativeContextMenu] Failed to show OS context menu:', error);
  }
}

/**
 * Convenience helper to handle React context menu events.
 */
export function handleNativeContextMenu(
  event: React.MouseEvent | MouseEvent,
  entries: NativeContextMenuEntry[],
): void {
  event.preventDefault();
  event.stopPropagation();
  void showNativeContextMenu(entries, { x: event.clientX, y: event.clientY });
}
