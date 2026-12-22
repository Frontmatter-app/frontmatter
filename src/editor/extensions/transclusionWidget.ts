import { EditorView, WidgetType } from '@codemirror/view';
import { handleTransclusionAction, navigateToReferenceSource } from './transclusionActions';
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
    private executing: boolean = false,
    private object?: ResolvedObject | null,
    private markerStartPos?: number,
  ) {
    super();
  }

  eq(other: StatusWidget) {
    return (
      other.id === this.id &&
      other.status === this.status &&
      other.type === this.type &&
      other.name === this.name &&
      other.object?.source_path === this.object?.source_path &&
      other.object?.start_line === this.object?.start_line
    );
  }

  private appearance(): Appearance {
    const typeLabel = 'Reference';

    switch (this.status) {
      case 'sync':
        return { tone: 'var(--ds-success)', label: `${typeLabel}: ${this.name}`, detail: 'Synced' };
      case 'out-of-sync':
        return {
          tone: 'var(--ds-warning)',
          label: `${typeLabel}: ${this.name}`,
          detail: 'Reference modified',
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

    const nameEl = document.createElement('strong');
    nameEl.textContent = label;
    nameEl.style.color = 'var(--ds-fg)';
    textEl.appendChild(nameEl);

    const detailEl = document.createElement('span');
    detailEl.textContent = `(${detail})`;
    textEl.appendChild(detailEl);

    bar.appendChild(textEl);

    if (this.status !== 'not-found' && this.status !== 'unclosed') {
      const actions = document.createElement('span');
      actions.style.cssText = 'display: inline-flex; align-items: center; gap: 6px; flex: none;';
      if (this.object?.source_path) {
        actions.appendChild(this.buildSourceButton(this.object.source_path, this.object.start_line));
      }
      if (!view.state.readOnly) {
        actions.appendChild(this.buildActionButton(view, tone));
      }
      if (actions.childNodes.length > 0) {
        bar.appendChild(actions);
      }
    }

    return bar;
  }

  private buildSourceButton(sourcePath: string, startLine: number): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.style.cssText = `
      padding: 2px var(--ds-space-2);
      border-radius: var(--ds-radius-sm);
      border: 1px solid var(--ds-border);
      font-family: var(--ds-font);
      font-size: var(--ds-text-xs);
      font-weight: 500;
      flex: none;
      background: var(--ds-surface);
      color: var(--ds-fg-secondary);
      cursor: pointer;
    `;
    const fileName = sourcePath.split('/').pop() || sourcePath;
    button.textContent = 'Source';
    button.title = `Go to ${fileName}:${startLine}`;
    button.setAttribute('aria-label', `Go to source of ${this.name} in ${fileName}`);
    button.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      navigateToReferenceSource(sourcePath, startLine);
    });
    return button;
  }

  private buildActionButton(view: EditorView, tone: string): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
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
      cursor: pointer;
    `;

    button.textContent = 'Sync';
    button.setAttribute('aria-label', `Sync reference ${this.name}`);
    button.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      void handleTransclusionAction(view, this.type, this.id, this.markerStartPos);
    });

    return button;
  }

  ignoreEvent() {
    return true;
  }
}

export default StatusWidget;
