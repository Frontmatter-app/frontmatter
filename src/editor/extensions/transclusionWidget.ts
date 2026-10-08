import { EditorView, WidgetType } from '@codemirror/view';
import { handleTransclusionAction } from './transclusionActions';
import { referenceContextField } from './referenceContext';
import type { ResolvedObject } from './transclusionTypes';
import type { TransclusionType } from './shared/transclusionUtils';

export type TransclusionStatus = 'sync' | 'out-of-sync' | 'not-found' | 'unclosed';

interface Appearance {
  tone: string;
  label: string;
  detail: string;
}

/** Tinted fill for a status colour, so the bar reads in both themes. */
function tint(tone: string): string {
  return `color-mix(in srgb, ${tone} 12%, transparent)`;
}

class StatusWidget extends WidgetType {
  constructor(
    private type: TransclusionType,
    private id: string,
    private name: string,
    private status: TransclusionStatus,
    private executing: boolean,
    private object?: ResolvedObject,
  ) {
    super();
  }

  eq(other: StatusWidget) {
    return (
      other.id === this.id &&
      other.status === this.status &&
      other.type === this.type &&
      other.name === this.name &&
      // Without this the spinner outlived the run that started it: CodeMirror
      // reuses DOM whenever `eq` says nothing changed.
      other.executing === this.executing
    );
  }

  private appearance(): Appearance {
    const typeLabel = this.type === 'ref' ? 'Reference' : 'Execution Output';

    switch (this.status) {
      case 'sync':
        return { tone: 'var(--ds-success)', label: `${typeLabel}: ${this.name}`, detail: 'Synced' };
      case 'out-of-sync':
        return {
          tone: 'var(--ds-warning)',
          label: `${typeLabel}: ${this.name}`,
          detail: this.type === 'ref' ? 'Reference modified' : 'Source changed',
        };
      case 'unclosed':
        return {
          tone: 'var(--ds-danger)',
          label: `${typeLabel}: ${this.name}`,
          detail: `Missing closing <!-- /${this.type} --> marker`,
        };
      default:
        return {
          tone: 'var(--ds-danger)',
          label: `${typeLabel}: ${this.name}`,
          detail: 'Source block not found in workspace',
        };
    }
  }

  toDOM(view: EditorView) {
    const { tone, label, detail } = this.appearance();

    const bar = document.createElement('div');
    bar.className = 'cm-transclusion-status-bar';
    bar.setAttribute('role', 'status');
    bar.style.cssText = `
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--ds-space-2);
      padding: var(--ds-space-1) var(--ds-space-3);
      border: 1px solid ${tone};
      border-bottom: none;
      border-radius: var(--ds-radius-sm) var(--ds-radius-sm) 0 0;
      background-color: ${tint(tone)};
      color: ${tone};
      font-family: var(--ds-font);
      font-size: var(--ds-text-xs);
      user-select: none;
    `;

    const textEl = document.createElement('span');
    textEl.style.cssText = `display: flex; align-items: center; gap: var(--ds-space-1);`;

    const dot = document.createElement('span');
    dot.setAttribute('aria-hidden', 'true');
    dot.style.cssText = `
      width: 6px;
      height: 6px;
      border-radius: var(--ds-radius-pill);
      background-color: ${tone};
      flex: none;
    `;
    textEl.appendChild(dot);

    // `name` comes from the indexer, which derives it from document text — a
    // collaborator's heading or code can contain markup. It goes in as text,
    // never as HTML.
    const nameEl = document.createElement('strong');
    nameEl.textContent = label;
    nameEl.style.color = 'var(--ds-fg)';
    textEl.appendChild(nameEl);

    const detailEl = document.createElement('span');
    detailEl.textContent = `(${detail})`;
    textEl.appendChild(detailEl);

    bar.appendChild(textEl);

    if (this.status !== 'not-found' && this.status !== 'unclosed') {
      bar.appendChild(this.buildActionButton(view, tone));
    }

    if (!this.executing) return bar;

    // While a block runs its output is shown here rather than written into the
    // document, which only happens once at the end.
    const wrapper = document.createElement('div');
    wrapper.appendChild(bar);
    wrapper.appendChild(this.buildLiveOutput(view, tone));
    return wrapper;
  }

  private buildLiveOutput(view: EditorView, tone: string): HTMLElement {
    const pre = document.createElement('pre');
    pre.className = 'cm-transclusion-live-output';
    pre.setAttribute('aria-live', 'polite');
    pre.setAttribute('aria-label', 'Output so far');
    pre.style.cssText = `
      margin: 0;
      max-height: 12em;
      overflow-y: auto;
      padding: var(--ds-space-2) var(--ds-space-3);
      border: 1px solid ${tone};
      border-top: none;
      border-bottom: none;
      background-color: var(--ds-surface-sunken);
      color: var(--ds-fg-secondary);
      font-family: var(--ds-font-mono);
      font-size: var(--ds-text-xs);
      white-space: pre-wrap;
      word-break: break-word;
    `;

    const { liveOutput } = view.state.field(referenceContextField);

    const render = (text: string) => {
      pre.textContent = text;
      pre.hidden = text.length === 0;
      // Follow the tail, the way a terminal does.
      pre.scrollTop = pre.scrollHeight;
    };

    render(liveOutput.get(this.id));
    this.unsubscribe = liveOutput.subscribe(this.id, render);

    return pre;
  }

  /** Dropped when CodeMirror discards this widget's DOM. */
  private unsubscribe: (() => void) | null = null;

  destroy() {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private buildActionButton(view: EditorView, tone: string): HTMLButtonElement {
    const button = document.createElement('button');
    const isOutOfSync = this.status === 'out-of-sync';

    button.style.cssText = `
      padding: 2px var(--ds-space-2);
      border-radius: var(--ds-radius-sm);
      border: none;
      font-family: var(--ds-font);
      font-size: var(--ds-text-xs);
      font-weight: 500;
      flex: none;
      transition: background-color var(--ds-motion-fast) var(--ds-ease);
      background: ${isOutOfSync ? tone : 'var(--ds-surface-strong)'};
      color: ${isOutOfSync ? 'var(--ds-primary-contrast)' : 'var(--ds-fg)'};
      cursor: ${this.executing ? 'not-allowed' : 'pointer'};
    `;

    if (this.executing) {
      const spinner = document.createElement('span');
      spinner.className = 'exec-spinner';
      spinner.setAttribute('aria-hidden', 'true');
      button.appendChild(spinner);
      button.disabled = true;
      button.setAttribute('aria-label', 'Running');
      return button;
    }

    const runLabel = isOutOfSync ? 'Re-run' : 'Run';
    button.textContent = this.type === 'ref' ? 'Sync' : runLabel;
    button.setAttribute(
      'aria-label',
      this.type === 'ref' ? `Sync reference ${this.name}` : `${runLabel} ${this.name}`,
    );
    button.addEventListener('click', (e) => {
      e.preventDefault();
      // Execution state now comes back through the context field, which
      // redraws this widget — the button no longer fakes its own pending look.
      handleTransclusionAction(view, this.type, this.id);
    });

    return button;
  }

  ignoreEvent() {
    return true;
  }
}

export default StatusWidget;
