/** Short, non-blocking notice. Used when a silent failure would look like a no-op. */
export function showToast(message: string, durationMs = 2400): void {
  if (typeof document === 'undefined') return;

  const existing = document.getElementById('fm-toast');
  existing?.remove();

  const el = document.createElement('div');
  el.id = 'fm-toast';
  el.setAttribute('role', 'status');
  el.textContent = message;
  el.style.cssText = [
    'position:fixed',
    'bottom:24px',
    'left:50%',
    'transform:translateX(-50%)',
    'z-index:10000',
    'padding:8px 14px',
    'border-radius:8px',
    'background:var(--ds-bg-elevated, var(--editor-secondary-bg, #222))',
    'color:var(--ds-fg, var(--editor-text-color, #fff))',
    'border:1px solid var(--ds-border, rgba(127,127,127,0.3))',
    'font-size:12px',
    'box-shadow:0 4px 16px rgba(0,0,0,0.18)',
  ].join(';');
  document.body.appendChild(el);
  window.setTimeout(() => el.remove(), durationMs);
}
