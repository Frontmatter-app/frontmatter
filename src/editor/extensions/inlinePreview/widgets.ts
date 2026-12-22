import { EditorView, WidgetType } from '@codemirror/view';
import { markdown, normalizeMarkdownUrl, type MarkdownReferences } from './markdown';
import { resolveImageUrl } from '../../../images/imageService';

/**
 * KaTeX is ~270 kB and only needed once a document actually contains math, so
 * it is fetched on first use rather than shipped in the initial bundle.
 *
 * `toDOM` must return synchronously, so the formula is rendered as plain text
 * and upgraded in place when the module arrives.
 */
let katexModule: typeof import('katex').default | null = null;
let katexPromise: Promise<typeof import('katex').default> | null = null;

function loadKatex(): Promise<typeof import('katex').default> {
  if (!katexPromise) {
    katexPromise = import('katex').then((module) => {
      katexModule = module.default;
      return katexModule;
    });
  }
  return katexPromise;
}

interface MathRenderOptions {
  displayMode: boolean;
  throwOnError: boolean;
  trust: boolean;
  strict: 'warn';
}

function renderMath(
  katexInstance: typeof import('katex').default,
  formula: string,
  target: HTMLElement,
  options: MathRenderOptions,
): void {
  try {
    katexInstance.render(formula, target, options);
    target.classList.remove('cm-math-preview-error');
  } catch (error) {
    target.classList.add('cm-math-preview-error');
    target.textContent = formula;
    target.title = error instanceof Error ? error.message : 'Invalid math';
  }
}

function attachImageLifecycleHandlers(img: HTMLImageElement, view: EditorView) {
  img.addEventListener('load', () => view.requestMeasure(), { once: true });
  img.addEventListener('error', () => {
    const ph = document.createElement('div');
    ph.className = 'cm-inline-preview-image-error';
    ph.textContent = `Image not found: ${img.alt || img.src}`;
    img.replaceWith(ph);
    view.requestMeasure();
  }, { once: true });
}

function parseImageDimensions(alt: string): { cleanAlt: string; width?: number; height?: number } {
  const pipeIndex = alt.lastIndexOf('|');
  const candidate = pipeIndex !== -1 ? alt.slice(pipeIndex + 1).trim() : alt.trim();
  const dimMatch = candidate.match(/^(\d+)(?:x(\d+))?$/);
  if (dimMatch) {
    const width = parseInt(dimMatch[1], 10);
    const height = dimMatch[2] ? parseInt(dimMatch[2], 10) : undefined;
    const cleanAlt = pipeIndex !== -1 ? alt.slice(0, pipeIndex).trim() : '';
    return { cleanAlt, width, height };
  }
  return { cleanAlt: alt };
}

export class ImageWidget extends WidgetType {
  private parsedDim: { cleanAlt: string; width?: number; height?: number };

  constructor(
    readonly url: string,
    readonly alt: string,
    readonly inline: boolean,
    readonly from?: number,
    readonly to?: number,
    readonly linkUrl?: string,
    readonly linkTitle?: string,
  ) {
    super();
    this.parsedDim = parseImageDimensions(alt);
  }

  eq(other: ImageWidget) {
    return (
      other.url === this.url &&
      other.alt === this.alt &&
      other.inline === this.inline &&
      other.linkUrl === this.linkUrl &&
      other.linkTitle === this.linkTitle
    );
  }

  ignoreEvent() {
    return false;
  }

  get estimatedHeight() {
    if (this.inline) return -1;
    return this.parsedDim.height ?? 220;
  }

  toDOM(view: EditorView) {
    const { cleanAlt, width, height } = this.parsedDim;

    if (this.inline) {
      const img = document.createElement('img');
      img.className = 'cm-inline-preview-image';
      img.src = resolveImageUrl(this.url);
      img.alt = cleanAlt;
      if (width) {
        img.style.width = `${width}px`;
        img.style.maxWidth = '100%';
      }
      if (height) img.style.height = `${height}px`;
      img.dataset.inlinePreviewImage = 'true';
      img.dataset.imageUrl = this.url;
      img.dataset.imageAlt = cleanAlt;
      attachImageLifecycleHandlers(img, view);
      if (this.linkUrl) {
        const a = document.createElement('a');
        a.href = this.linkUrl;
        a.dataset.inlinePreviewLink = this.linkUrl;
        a.title = this.linkTitle ? `${this.linkTitle} - Cmd/Ctrl-click to open` : 'Cmd/Ctrl-click to open';
        a.style.cssText = 'color:var(--editor-link-color);text-decoration:none;cursor:pointer;display:inline-block';
        a.appendChild(img);
        return a;
      }
      return img;
    }

    const container = document.createElement('div');
    container.className = 'cm-block-preview cm-block-image-preview inline-image-preview-container';
    container.dataset.isBlockPreview = 'true';
    container.dataset.blockPreviewKind = 'image';

    const img = document.createElement('img');
    img.className = 'cm-block-image-preview-media';
    img.src = resolveImageUrl(this.url);
    img.alt = cleanAlt;
    if (width) {
      img.style.width = `${width}px`;
      img.style.maxWidth = '100%';
    }
    if (height) img.style.height = `${height}px`;
    img.dataset.inlinePreviewImage = 'true';
    img.dataset.imageUrl = this.url;
    img.dataset.imageAlt = cleanAlt;
    attachImageLifecycleHandlers(img, view);
    container.appendChild(img);

    if (cleanAlt) {
      const caption = document.createElement('div');
      caption.className = 'cm-block-image-preview-caption';
      caption.innerText = cleanAlt;
      container.appendChild(caption);
    }

    return container;
  }
}

/**
 * Structural comparison of two link-reference maps.
 *
 * This was an identity check, and `docMetaField` allocates a fresh map on every
 * document change — so `eq` was always false and every table in the document
 * was torn down and re-rendered through `markdown.render` on each keystroke.
 * Most documents define no link references at all, which makes this O(1).
 */
function sameReferences(a: MarkdownReferences, b: MarkdownReferences) {
  if (a === b) return true;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => {
    const left = a[key];
    const right = b[key];
    return right !== undefined && left.href === right.href && left.title === right.title;
  });
}

const tableHtmlCache = new Map<string, string>();
const MAX_TABLE_CACHE = 64;

function renderTableCached(rawMarkdown: string, references: MarkdownReferences): string {
  const refKey = Object.keys(references)
    .sort()
    .map((k) => `${k}:${references[k].href}:${references[k].title ?? ''}`)
    .join('|');
  const key = refKey ? `${refKey}\n---\n${rawMarkdown}` : rawMarkdown;
  const cached = tableHtmlCache.get(key);
  if (cached !== undefined) return cached;

  const html = markdown.render(rawMarkdown, { references });
  if (tableHtmlCache.size >= MAX_TABLE_CACHE) {
    const oldest = tableHtmlCache.keys().next().value;
    if (oldest !== undefined) tableHtmlCache.delete(oldest);
  }
  tableHtmlCache.set(key, html);
  return html;
}

function annotateTableDOM(table: HTMLTableElement) {
  const headRows = table.querySelectorAll('thead > tr');
  headRows.forEach((tr, rowIdx) => {
    (tr as HTMLElement).dataset.tableLine = String(rowIdx);
    Array.from(tr.children).forEach((cell, colIdx) => {
      (cell as HTMLElement).dataset.tableCol = String(colIdx);
    });
  });

  const bodyRows = table.querySelectorAll('tbody > tr');
  bodyRows.forEach((tr, rowIdx) => {
    // Line offset 0 is the header row and 1 is the separator row.
    (tr as HTMLElement).dataset.tableLine = String(rowIdx + 2);
    Array.from(tr.children).forEach((cell, colIdx) => {
      (cell as HTMLElement).dataset.tableCol = String(colIdx);
    });
  });

  const links = table.querySelectorAll('a[href]');
  links.forEach((anchor) => {
    const a = anchor as HTMLAnchorElement;
    const rawHref = a.getAttribute('href') ?? '';
    if (normalizeMarkdownUrl(rawHref) !== '') {
      a.dataset.inlinePreviewLink = rawHref;
      const existingTitle = a.getAttribute('title');
      a.title = existingTitle ? `${existingTitle} - Cmd/Ctrl-click to open` : 'Cmd/Ctrl-click to open';
    }
  });
}

export class TableWidget extends WidgetType {
  constructor(
    readonly rawMarkdown: string,
    readonly references: MarkdownReferences = {},
    readonly from?: number,
  ) {
    super();
  }

  eq(other: TableWidget) {
    return (
      other.rawMarkdown === this.rawMarkdown &&
      sameReferences(other.references, this.references)
    );
  }

  ignoreEvent() {
    return false;
  }

  get estimatedHeight() {
    return 160;
  }

  toDOM() {
    const wrap = document.createElement('div');
    wrap.className = 'cm-block-preview cm-table-preview-wrap';
    wrap.dataset.isBlockPreview = 'true';
    wrap.dataset.blockPreviewKind = 'table';

    const rendered = document.createElement('div');
    rendered.innerHTML = renderTableCached(this.rawMarkdown, this.references);
    const table = rendered.querySelector('table');
    if (!table) {
      const fallback = document.createElement('pre');
      fallback.textContent = this.rawMarkdown;
      wrap.appendChild(fallback);
      return wrap;
    }

    annotateTableDOM(table);
    table.classList.add('inline-table-preview', 'cm-table-preview');
    wrap.appendChild(table);
    return wrap;
  }
}

export function preloadKatex() {
  void loadKatex();
}

export class MathWidget extends WidgetType {
  constructor(
    readonly formula: string,
    readonly displayMode: boolean,
    readonly from?: number,
    readonly to?: number,
  ) {
    super();
  }

  eq(other: MathWidget) {
    return (
      other.formula === this.formula &&
      other.displayMode === this.displayMode
    );
  }

  ignoreEvent() {
    return false;
  }

  get estimatedHeight() {
    return this.displayMode ? 96 : -1;
  }

  toDOM() {
    const wrap = document.createElement(this.displayMode ? 'div' : 'span');
    wrap.className = this.displayMode ? 'cm-block-preview cm-math-preview-block' : 'cm-math-preview-inline';
    if (this.displayMode) {
      wrap.dataset.isBlockPreview = 'true';
      wrap.dataset.blockPreviewKind = 'math';
    }

    const options: MathRenderOptions = {
      displayMode: this.displayMode,
      throwOnError: false,
      trust: false,
      strict: 'warn',
    };

    if (katexModule) {
      renderMath(katexModule, this.formula, wrap, options);
      return wrap;
    }

    // Show the source until KaTeX loads, then swap in the typeset output.
    wrap.textContent = this.formula;
    loadKatex()
      .then((katexInstance) => {
        if (wrap.isConnected) renderMath(katexInstance, this.formula, wrap, options);
      })
      .catch(() => {
        wrap.classList.add('cm-math-preview-error');
        wrap.title = 'Could not load the math renderer';
      });

    return wrap;
  }
}

export { DiagramWidget } from './diagramWidget';

export class CheckboxWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly from?: number,
  ) {
    super();
  }

  eq(other: CheckboxWidget) {
    return other.checked === this.checked;
  }

  ignoreEvent() {
    return false;
  }

  toDOM() {
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = this.checked;
    box.className = 'cm-task-preview-checkbox';
    return box;
  }
}
