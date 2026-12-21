import { EditorView, WidgetType } from '@codemirror/view';

let diagramRenderId = 0;
const diagramSvgCache = new Map<string, string>();
const MAX_DIAGRAM_CACHE = 64;

function cacheDiagramSvg(source: string, svg: string) {
  if (diagramSvgCache.size >= MAX_DIAGRAM_CACHE) {
    const oldest = diagramSvgCache.keys().next().value;
    if (oldest !== undefined) diagramSvgCache.delete(oldest);
  }
  diagramSvgCache.set(source, svg);
}
let mermaidModulePromise: Promise<typeof import('mermaid').default> | null = null;

async function getMermaid() {
  if (!mermaidModulePromise) {
    mermaidModulePromise = import('mermaid').then(module => {
      module.default.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: 'base',
        fontFamily: 'var(--editor-font-family, system-ui)',
      });
      return module.default;
    });
  }
  return mermaidModulePromise;
}

export class DiagramWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly diagramType: string,
    readonly from?: number,
    readonly to?: number,
  ) {
    super();
  }

  eq(other: DiagramWidget) {
    return (
      other.source === this.source &&
      other.diagramType === this.diagramType &&
      other.from === this.from &&
      other.to === this.to
    );
  }

  ignoreEvent() {
    return false;
  }

  get estimatedHeight() {
    return 260;
  }

  toDOM(view: EditorView) {
    const wrap = document.createElement('div');
    wrap.className = 'cm-block-preview cm-diagram-preview';
    if (this.from !== undefined) wrap.dataset.sourceFrom = String(this.from);
    if (this.to !== undefined) wrap.dataset.sourceTo = String(this.to);
    wrap.dataset.isBlockPreview = 'true';

    const body = document.createElement('div');
    body.className = 'cm-diagram-preview-body';
    const cachedSvg = diagramSvgCache.get(this.source);
    if (cachedSvg) {
      body.innerHTML = cachedSvg;
      wrap.appendChild(body);
      return wrap;
    }

    body.textContent = 'Rendering diagram...';
    wrap.appendChild(body);

    const id = `frontmatter-mermaid-${Date.now()}-${diagramRenderId++}`;
    getMermaid()
      .then(mermaid => mermaid.render(id, this.source))
      .then(({ svg }) => {
        cacheDiagramSvg(this.source, svg);
        body.innerHTML = svg;
        if (wrap.isConnected) {
          view.requestMeasure();
        } else {
          requestAnimationFrame(() => {
            if (wrap.isConnected) view.requestMeasure();
          });
        }
      })
      .catch((error) => {
        // Clean up any dangling temporary elements Mermaid may leave on render error
        document.getElementById(`d${id}`)?.remove();
        body.classList.add('cm-diagram-preview-error');
        body.textContent = error instanceof Error ? error.message : 'Invalid Mermaid diagram';
        if (wrap.isConnected) {
          view.requestMeasure();
        } else {
          requestAnimationFrame(() => {
            if (wrap.isConnected) view.requestMeasure();
          });
        }
      });

    return wrap;
  }
}
