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
  subitems?: NativeContextMenuEntry[];
  onSelect?: () => void | Promise<void>;
  danger?: boolean;
}

export type NativeContextMenuEntry =
  | NativeContextMenuItem
  | { id?: string; divider: true; isSeparator?: true }
  | null
  | undefined
  | false;

const isMac = typeof navigator !== 'undefined' && /Mac|iPod|iPhone|iPad/.test(navigator.platform);
const VIEWPORT_MARGIN = 8;

const actionHandlers = new Map<string, () => void | Promise<void>>();
let listenerPromise: Promise<void> | null = null;
let activeFallbackCleanup: (() => void) | null = null;
let lastPointerCoords: { x: number; y: number } = { x: 120, y: 120 };

if (typeof window !== 'undefined') {
  window.addEventListener(
    'contextmenu',
    (e) => {
      if (e.clientX || e.clientY) {
        lastPointerCoords = { x: e.clientX, y: e.clientY };
      }
    },
    true,
  );
}

function isSeparatorEntry(entry: Exclude<NativeContextMenuEntry, null | undefined | false>): boolean {
  return ('divider' in entry && entry.divider === true) || Boolean((entry as NativeContextMenuItem).isSeparator);
}

/**
 * Strips falsy entries and collapses leading, trailing, or consecutive
 * separators so conditional sections never leave double dividers behind.
 */
export function normalizeMenuEntries(
  entries: NativeContextMenuEntry[],
): Array<Exclude<NativeContextMenuEntry, null | undefined | false>> {
  const cleaned: Array<Exclude<NativeContextMenuEntry, null | undefined | false>> = [];
  for (const entry of entries) {
    if (!entry) continue;
    if (isSeparatorEntry(entry)) {
      if (cleaned.length === 0 || isSeparatorEntry(cleaned[cleaned.length - 1])) {
        continue;
      }
      cleaned.push(entry);
      continue;
    }
    const item = entry as NativeContextMenuItem;
    if (item.subitems) {
      const normalizedSubs = normalizeMenuEntries(item.subitems);
      if (normalizedSubs.length === 0) continue;
      cleaned.push({ ...item, subitems: normalizedSubs });
    } else {
      cleaned.push(item);
    }
  }
  while (cleaned.length > 0 && isSeparatorEntry(cleaned[cleaned.length - 1])) {
    cleaned.pop();
  }
  return cleaned;
}

function ensureListener(): Promise<void> {
  if (!listenerPromise) {
    listenerPromise = listen<string>('context-menu-action', (event) => {
      const actionId = event.payload;
      const handler = actionHandlers.get(actionId);
      actionHandlers.clear();
      if (handler) {
        try {
          void handler();
        } catch (err) {
          console.error(`[NativeContextMenu] Error executing handler for ${actionId}:`, err);
        }
      }
    })
      .then(() => undefined)
      .catch((err) => {
        listenerPromise = null;
        console.error('[NativeContextMenu] Failed to attach listener:', err);
      });
  }
  return listenerPromise;
}

function convertEntries(
  entries: Array<Exclude<NativeContextMenuEntry, null | undefined | false>>,
  prefix: string,
): ContextMenuItemDef[] {
  const result: ContextMenuItemDef[] = [];

  entries.forEach((entry, idx) => {
    if (isSeparatorEntry(entry)) {
      result.push({
        id: ('id' in entry && entry.id) || `${prefix}_sep_${idx}`,
        label: '',
        is_separator: true,
      });
      return;
    }

    const item = entry as NativeContextMenuItem;
    const itemId = `${prefix}_${item.id || `item_${idx}`}`;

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
      const normalizedSubs = normalizeMenuEntries(item.subitems);
      if (normalizedSubs.length > 0) {
        def.subitems = convertEntries(normalizedSubs, `${itemId}_sub`);
      }
    }

    result.push(def);
  });

  return result;
}

function formatShortcutLabel(accelerator?: string): string {
  if (!accelerator) return '';
  if (!isMac) {
    return accelerator.replace(/CmdOrCtrl/gi, 'Ctrl');
  }
  return accelerator
    .replace(/CmdOrCtrl\+/gi, '⌘')
    .replace(/Cmd\+/gi, '⌘')
    .replace(/Command\+/gi, '⌘')
    .replace(/Shift\+/gi, '⇧')
    .replace(/Alt\+/gi, '⌥')
    .replace(/Option\+/gi, '⌥')
    .replace(/Ctrl\+/gi, '⌃');
}

function clampMenuToViewport(el: HTMLElement, targetX: number, targetY: number) {
  const rect = el.getBoundingClientRect();
  const w = rect.width || 210;
  const h = rect.height || 180;
  const vw = window.innerWidth || 1024;
  const vh = window.innerHeight || 768;

  let x = targetX;
  let y = targetY;
  if (x + w > vw - VIEWPORT_MARGIN) x = Math.max(VIEWPORT_MARGIN, vw - w - VIEWPORT_MARGIN);
  if (y + h > vh - VIEWPORT_MARGIN) y = Math.max(VIEWPORT_MARGIN, vh - h - VIEWPORT_MARGIN);
  if (x < VIEWPORT_MARGIN) x = VIEWPORT_MARGIN;
  if (y < VIEWPORT_MARGIN) y = VIEWPORT_MARGIN;

  el.style.left = `${Math.round(x)}px`;
  el.style.top = `${Math.round(y)}px`;
}

export function dismissFallbackContextMenu(): void {
  if (activeFallbackCleanup) {
    const clean = activeFallbackCleanup;
    activeFallbackCleanup = null;
    clean();
  }
}

function buildFallbackMenuPanel(
  entries: Array<Exclude<NativeContextMenuEntry, null | undefined | false>>,
  onDismiss: () => void,
): HTMLDivElement {
  const panel = document.createElement('div');
  panel.className = 'ds-menu';
  panel.dataset.contextMenu = 'true';
  panel.setAttribute('role', 'menu');
  panel.style.cssText = `
    position: fixed;
    z-index: 99998;
    min-width: 212px;
    max-width: 300px;
    user-select: none;
    animation: ds-rise var(--ds-motion-fast, 120ms) var(--ds-ease, ease-out);
  `;

  let openSubPanel: HTMLDivElement | null = null;
  const closeSubPanel = () => {
    if (openSubPanel) {
      openSubPanel.remove();
      openSubPanel = null;
    }
  };

  for (const entry of entries) {
    if (isSeparatorEntry(entry)) {
      const hr = document.createElement('hr');
      hr.className = 'ds-menu__separator';
      hr.setAttribute('role', 'separator');
      panel.appendChild(hr);
      continue;
    }

    const item = entry as NativeContextMenuItem;
    const enabled = item.enabled ?? true;
    const subEntries = item.subitems ? normalizeMenuEntries(item.subitems) : [];
    const hasSubmenu = subEntries.length > 0;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `ds-menu__item${item.danger ? ' ds-menu__item--danger' : ''}`;
    btn.setAttribute('role', 'menuitem');
    if (hasSubmenu) btn.setAttribute('aria-haspopup', 'menu');
    if (item.id) btn.dataset.menuItemId = item.id;
    btn.disabled = !enabled;
    btn.style.width = '100%';

    if (item.checked !== undefined) {
      const check = document.createElement('span');
      check.textContent = item.checked ? '✓' : '';
      check.style.cssText = 'width: 14px; display: inline-block; text-align: center; flex: none;';
      btn.appendChild(check);
    }

    const labelSpan = document.createElement('span');
    labelSpan.textContent = item.label || '';
    labelSpan.style.cssText = 'flex: 1 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;';
    btn.appendChild(labelSpan);

    if (hasSubmenu) {
      const arrow = document.createElement('span');
      arrow.className = 'ds-menu__shortcut';
      arrow.textContent = '▸';
      btn.appendChild(arrow);
    } else if (item.accelerator) {
      const shortcut = document.createElement('span');
      shortcut.className = 'ds-menu__shortcut';
      shortcut.textContent = formatShortcutLabel(item.accelerator);
      btn.appendChild(shortcut);
    }

    btn.addEventListener('mouseenter', () => {
      closeSubPanel();
      if (!enabled || !hasSubmenu) return;
      const sub = buildFallbackMenuPanel(subEntries, onDismiss);
      document.body.appendChild(sub);
      const itemRect = btn.getBoundingClientRect();
      const subRect = sub.getBoundingClientRect();
      const subW = subRect.width || 200;
      const vw = window.innerWidth || 1024;
      const placeLeft = itemRect.right + subW + VIEWPORT_MARGIN > vw;
      const subX = placeLeft ? itemRect.left - subW - 4 : itemRect.right + 4;
      clampMenuToViewport(sub, subX, itemRect.top - 4);
      openSubPanel = sub;
    });

    btn.addEventListener('mousedown', (e) => {
      // Keep editor focus & selection intact while clicking menu buttons.
      e.preventDefault();
      e.stopPropagation();
    });

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!enabled || hasSubmenu) return;
      onDismiss();
      if (item.onSelect) {
        try {
          void item.onSelect();
        } catch (err) {
          console.error('[NativeContextMenu] Error executing fallback menu item:', err);
        }
      }
    });

    panel.appendChild(btn);
  }

  // Ensure nested submenus clean up when their parent panel is removed.
  const origRemove = panel.remove.bind(panel);
  panel.remove = () => {
    closeSubPanel();
    origRemove();
  };

  return panel;
}

function renderFallbackContextMenu(
  entries: Array<Exclude<NativeContextMenuEntry, null | undefined | false>>,
  position?: { x: number; y: number } | null,
): void {
  if (typeof document === 'undefined') return;
  dismissFallbackContextMenu();

  const coords = position ?? lastPointerCoords;
  const panel = buildFallbackMenuPanel(entries, dismissFallbackContextMenu);
  document.body.appendChild(panel);
  clampMenuToViewport(panel, coords.x, coords.y);

  const onMouseDown = (e: MouseEvent) => {
    const target = e.target as Element | null;
    if (target?.closest?.('[data-context-menu="true"]')) return;
    dismissFallbackContextMenu();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      dismissFallbackContextMenu();
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const buttons = Array.from(
        panel.querySelectorAll<HTMLButtonElement>('button.ds-menu__item:not(:disabled)'),
      );
      if (buttons.length === 0) return;
      e.preventDefault();
      const idx = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const step = e.key === 'ArrowDown' ? 1 : -1;
      const nextIdx = idx === -1 ? (step > 0 ? 0 : buttons.length - 1) : (idx + step + buttons.length) % buttons.length;
      buttons[nextIdx]?.focus();
    }
  };

  const onDismissEvent = () => dismissFallbackContextMenu();

  // Defer outside-listener attachment by a tick so the opening right-click
  // event sequence cannot immediately dismiss the newly mounted menu.
  const timer = setTimeout(() => {
    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('scroll', onDismissEvent, true);
    window.addEventListener('blur', onDismissEvent);
    window.addEventListener('resize', onDismissEvent);
  }, 0);
  window.addEventListener('keydown', onKeyDown, true);

  activeFallbackCleanup = () => {
    clearTimeout(timer);
    window.removeEventListener('mousedown', onMouseDown, true);
    window.removeEventListener('scroll', onDismissEvent, true);
    window.removeEventListener('blur', onDismissEvent);
    window.removeEventListener('resize', onDismissEvent);
    window.removeEventListener('keydown', onKeyDown, true);
    panel.remove();
  };
}

function hasTauriRuntime(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean((window as any).__TAURI_INTERNALS__) &&
    !(window as any).__TAURI_INTERNALS__?.__isFallbackShim
  );
}

function isBrowserFallbackShim(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean((window as any).__TAURI_INTERNALS__?.__isFallbackShim)
  );
}

/**
 * Spawns a genuine OS-level popup menu at the cursor coordinates, falling back
 * to an accessible Kami `.ds-menu` popup when running in a browser preview or
 * if the native popup command is unavailable.
 */
export async function showNativeContextMenu(
  entries: NativeContextMenuEntry[],
  position?: { x: number; y: number } | null,
): Promise<void> {
  const normalized = normalizeMenuEntries(entries);
  if (normalized.length === 0) return;

  if (position) {
    lastPointerCoords = { x: position.x, y: position.y };
  }

  if (isBrowserFallbackShim()) {
    renderFallbackContextMenu(normalized, position);
    return;
  }

  const tauriActive = hasTauriRuntime();
  if (tauriActive) {
    await ensureListener();
  }

  // Drop handlers from any previously opened (e.g. dismissed) menu session.
  actionHandlers.clear();
  const sessionPrefix = `cm_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const items = convertEntries(normalized, sessionPrefix);
  if (items.length === 0) return;

  try {
    await invoke('show_context_menu', {
      items,
      x: position ? Math.round(position.x) : null,
      y: position ? Math.round(position.y) : null,
    });
  } catch (error) {
    if (tauriActive) {
      console.warn('[NativeContextMenu] Falling back to in-app context menu:', error);
    }
    actionHandlers.clear();
    renderFallbackContextMenu(normalized, position);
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
