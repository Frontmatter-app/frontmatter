import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { EditorView, WidgetType } from '@codemirror/view';
import { getThemeConfig } from '../editor/themes/themeConfig';
import { getSettings } from '../settings/settingsStore';
import {
  buildFrontmatterCodeFiles,
  isHiddenBackgroundFile,
} from './parseBlock';
import {
  CALLER_WORKFLOW_PATH,
  generateCallerWorkflowYaml,
} from './recordWorkflow';
import {
  getLoadedFrontmatterCodeModule,
  loadFrontmatterCodeModule,
  type FrontmatterCodeModule,
} from './loader';
import { createTauriFolderPort, folderTitleFromPath } from './folderPort';
import type {
  FrontmatterCodeBlockSpec,
  FrontmatterCodeFile,
  FrontmatterCodeFolderPort,
  FrontmatterCodeLoadedFolder,
  FrontmatterCodeMeta,
  FrontmatterCodeTheme,
} from './types';

const folderDataCache = new Map<string, FrontmatterCodeLoadedFolder>();

function cacheKey(documentPath: string, folder: string): string {
  return `${documentPath}::${folder}`;
}

function isDarkEditorTheme(themeType: string): boolean {
  return themeType.includes('dark');
}

function buildThemeOverrides(): {
  theme: FrontmatterCodeTheme;
  themeOverrides: Record<string, string>;
} {
  const cfg = getThemeConfig();
  const dark = isDarkEditorTheme(getSettings().themeType);

  return {
    theme: dark ? 'dark' : 'minimal',
    themeOverrides: {
      '--cf-bg': cfg.backgroundColor,
      '--cf-surface': cfg.secondaryBgColor,
      '--cf-surface-elevated': cfg.fencedCodeBg,
      '--cf-browser-bar': cfg.secondaryBgColor,
      '--cf-border': cfg.fencedCodeBorder,
      '--cf-border-subtle': cfg.fencedCodeBorder,
      '--cf-text': cfg.textColor,
      '--cf-text-muted': cfg.emphasisColor,
      '--cf-accent': cfg.linkColor,
      '--cf-accent-fg': '#ffffff',
      '--cf-radius': '8px',
      '--cf-radius-sm': '5px',
      '--cf-shadow': 'none',
      '--cf-font-sans': cfg.fontFamily,
      '--cf-diff-line-bg': dark ? 'rgba(88, 166, 255, 0.14)' : 'rgba(9, 105, 218, 0.08)',
      '--cf-diff-gutter': cfg.linkColor,
      ...(dark
        ? {
            '--cf-syn-keyword': '#ff7b72',
            '--cf-syn-string': '#a5d6ff',
            '--cf-syn-number': '#79c0ff',
            '--cf-syn-comment': '#8b949e',
            '--cf-syn-tag': '#7ee787',
            '--cf-syn-attr': '#79c0ff',
            '--cf-syn-func': '#d2a8ff',
            '--cf-syn-type': '#ffa657',
            '--cf-syn-operator': '#c9d1d9',
          }
        : {
            '--cf-syn-keyword': '#cf222e',
            '--cf-syn-string': '#0a3069',
            '--cf-syn-number': '#0550ae',
            '--cf-syn-comment': '#6e7781',
            '--cf-syn-tag': '#116329',
            '--cf-syn-attr': '#0550ae',
            '--cf-syn-func': '#8250df',
            '--cf-syn-type': '#953800',
            '--cf-syn-operator': '#24292f',
          }),
    },
  };
}

function createActionButton(label: string, onClick: () => void): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'cm-fmcode-btn';
  btn.textContent = label;
  btn.addEventListener('mousedown', (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  btn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    onClick();
  });
  return btn;
}

export class FrontmatterCodeWidget extends WidgetType {
  private root: Root | null = null;
  private saveTimer: number | null = null;
  private disposed = false;

  constructor(
    readonly spec: FrontmatterCodeBlockSpec,
    readonly rawSource: string,
    readonly documentPath: string,
    readonly port?: FrontmatterCodeFolderPort,
  ) {
    super();
  }

  eq(other: FrontmatterCodeWidget): boolean {
    return (
      other.rawSource === this.rawSource &&
      other.documentPath === this.documentPath &&
      other.spec.folder === this.spec.folder
    );
  }

  ignoreEvent(): boolean {
    return true;
  }

  get estimatedHeight(): number {
    return this.spec.height ?? 360;
  }

  destroy(): void {
    this.disposed = true;
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    const root = this.root;
    this.root = null;
    if (root) {
      queueMicrotask(() => root.unmount());
    }
  }

  toDOM(view: EditorView): HTMLElement {
    this.disposed = false;

    const wrap = document.createElement('div');
    wrap.className = 'cm-block-preview cm-fmcode-preview';
    wrap.dataset.isBlockPreview = 'true';
    wrap.dataset.blockPreviewKind = 'frontmattercode';

    const body = document.createElement('div');
    body.className = 'cm-fmcode-body';
    wrap.appendChild(body);

    const folderPort = this.port ?? createTauriFolderPort(this.documentPath);
    const key = this.spec.folder ? cacheKey(this.documentPath, this.spec.folder) : null;
    const cachedFolder = key ? folderDataCache.get(key) : undefined;
    const cachedMod = getLoadedFrontmatterCodeModule();

    let currentFiles: Record<string, string> = cachedFolder
      ? { ...cachedFolder.files }
      : { ...this.spec.inlineFiles };
    let currentMeta: FrontmatterCodeMeta = cachedFolder ? { ...cachedFolder.meta } : {};
    let loadedModule: FrontmatterCodeModule | null = cachedMod ?? null;
    let folderMissing = false;
    let loadError: string | null = null;

    const scheduleSave = (nextFiles: Record<string, FrontmatterCodeFile>) => {
      const folder = this.spec.folder;
      if (!folder) return;
      if (this.saveTimer !== null) {
        window.clearTimeout(this.saveTimer);
      }
      this.saveTimer = window.setTimeout(() => {
        let changed = false;
        for (const [name, file] of Object.entries(nextFiles)) {
          if (currentFiles[name] !== file.code) {
            currentFiles[name] = file.code;
            changed = true;
            folderPort.writeFile(folder, name, file.code).catch((err) => {
              console.warn('[frontmattercode] failed to save file', name, err);
            });
          }
        }
        if (changed && key) {
          folderDataCache.set(key, {
            meta: { ...currentMeta },
            files: { ...currentFiles },
          });
        }
      }, 300);
    };

    const requestMeasure = () => {
      if (this.disposed) return;
      requestAnimationFrame(() => {
        if (!this.disposed && wrap.isConnected) view.requestMeasure();
      });
    };

    const renderFallback = () => {
      if (this.root) {
        const old = this.root;
        this.root = null;
        queueMicrotask(() => old.unmount());
      }
      body.innerHTML = '';

      if (loadError) {
        const prompt = document.createElement('div');
        prompt.className = 'cm-fmcode-empty';
        prompt.textContent = `Could not read ${this.spec.folder ?? 'demo'}: ${loadError}`;
        body.appendChild(prompt);
        requestMeasure();
        return;
      }

      if (folderMissing && this.spec.folder) {
        const folder = this.spec.folder;
        const prompt = document.createElement('div');
        prompt.className = 'cm-fmcode-empty';

        const msg = document.createElement('span');
        msg.textContent = `${folder} does not exist yet.`;
        prompt.appendChild(msg);

        prompt.appendChild(
          createActionButton('Create demo', () => {
            folderPort
              .scaffoldDemo(folder)
              .then((loaded) => {
                if (this.disposed) return;
                folderMissing = false;
                currentMeta = loaded.meta;
                currentFiles = loaded.files;
                if (key) {
                  folderDataCache.set(key, {
                    meta: { ...loaded.meta },
                    files: { ...loaded.files },
                  });
                }
                renderBody();
              })
              .catch((err) => {
                console.warn('[frontmattercode] failed to scaffold demo', err);
              });
          }),
        );
        body.appendChild(prompt);
        requestMeasure();
        return;
      }

      const notice = document.createElement('div');
      notice.className = 'cm-fmcode-empty';

      const text = document.createElement('div');
      text.textContent = 'Optional @frontmattercode/react package is not installed.';
      notice.appendChild(text);

      const cmd = document.createElement('code');
      cmd.className = 'cm-fmcode-cmd';
      cmd.textContent = 'npm install @frontmattercode/react';
      notice.appendChild(cmd);

      const fileNames = Object.keys(currentFiles);
      if (fileNames.length > 0) {
        const list = document.createElement('div');
        list.className = 'cm-fmcode-filelist';
        const visible = fileNames.filter(
          (name) => !isHiddenBackgroundFile(name, currentMeta, this.spec.hidden),
        );
        const hidden = fileNames.filter((name) =>
          isHiddenBackgroundFile(name, currentMeta, this.spec.hidden),
        );
        list.textContent = [
          visible.length ? `Visible: ${visible.join(', ')}` : '',
          hidden.length ? `Background: ${hidden.join(', ')}` : '',
        ]
          .filter(Boolean)
          .join(' · ');
        notice.appendChild(list);
      }

      body.appendChild(notice);
      requestMeasure();
    };

    const renderBody = () => {
      if (this.disposed) return;
      if (loadError || folderMissing || !loadedModule) {
        renderFallback();
        return;
      }

      const activeFile = this.spec.activeFile ?? currentMeta.activeFile;
      const files = buildFrontmatterCodeFiles(
        currentFiles,
        currentMeta,
        this.spec.hidden,
        this.spec.highlightLines,
        activeFile,
      );
      const title =
        currentMeta.title ??
        (this.spec.folder ? folderTitleFromPath(this.spec.folder) : 'Demo');
      const { theme, themeOverrides } = buildThemeOverrides();

      if (!this.root) {
        body.innerHTML = '';
        this.root = createRoot(body);
      }

      const requires =
        this.spec.requires.length > 0 ? this.spec.requires : currentMeta.requires;

      this.root.render(
        createElement(loadedModule.Playground, {
          example: {
            title,
            files,
            activeFile,
            entryHtml: currentMeta.entryHtml,
            autoRun: currentMeta.autoRun,
            requires,
            allow: currentMeta.allow,
            video: currentMeta.video,
          },
          layout: this.spec.layout ?? currentMeta.layout ?? 'split',
          theme: this.spec.theme ?? theme,
          themeOverrides,
          height: this.spec.height ?? currentMeta.height ?? 360,
          features: {
            console: this.spec.console ?? currentMeta.console ?? false,
            previewMode: this.spec.previewMode ?? currentMeta.previewMode ?? 'auto',
          },
          onFilesChange: this.spec.folder ? scheduleSave : undefined,
        }),
      );
      requestMeasure();
    };

    // Only surface recording workflow setup when the block declares a browser
    // or capability requirement and has no recorded video yet — and only if
    // the open folder is a git repo.
    const maybeAttachRecordAction = async () => {
      if (!this.spec.folder) return;
      if (!this.spec.browser && this.spec.requires.length === 0) return;
      if (currentMeta.video) return;

      try {
        const { invoke } = await import('../ipc/invoke');
        const workspace =
          (await invoke('get_window_workspace', {})) ??
          (await invoke('get_last_workspace', {}));
        if (!workspace) return;
        const isRepo = await invoke('git_is_repo', { path: workspace });
        if (!isRepo || this.disposed) return;

        const bar = document.createElement('div');
        bar.className = 'cm-fmcode-record-bar';
        const btn = createActionButton('Setup recording', () => {
          void (async () => {
            try {
              const fs = await import('@tauri-apps/plugin-fs');
              const workflowDir = `${workspace.replace(/\/+$/, '')}/.github/workflows`;
              const workflowFile = `${workspace.replace(/\/+$/, '')}/${CALLER_WORKFLOW_PATH}`;
              await fs.mkdir(workflowDir, { recursive: true });
              await fs.writeFile(
                workflowFile,
                new TextEncoder().encode(generateCallerWorkflowYaml()),
              );
              btn.textContent = 'Workflow ready — push to record';
            } catch (err) {
              console.warn('[frontmattercode] failed to write record workflow', err);
            }
          })();
        });
        bar.appendChild(btn);
        wrap.appendChild(bar);
        requestMeasure();
      } catch {
        // Ignore outside Tauri or when git is unavailable.
      }
    };

    if (cachedMod !== undefined && (!this.spec.folder || cachedFolder)) {
      renderBody();
      return wrap;
    }

    body.textContent = 'Loading demo...';

    void (async () => {
      const [mod] = await Promise.all([
        cachedMod !== undefined ? Promise.resolve(cachedMod) : loadFrontmatterCodeModule(),
        (async () => {
          if (!this.spec.folder || cachedFolder) return;
          try {
            const exists = await folderPort.exists(this.spec.folder);
            if (!exists) {
              folderMissing = true;
              return;
            }
            const loaded = await folderPort.readFolder(this.spec.folder);
            currentMeta = loaded.meta;
            currentFiles = loaded.files;
            if (key) {
              folderDataCache.set(key, {
                meta: { ...loaded.meta },
                files: { ...loaded.files },
              });
            }
          } catch (err) {
            console.warn('[frontmattercode] failed to read demo folder', err);
            loadError = err instanceof Error ? err.message : String(err);
          }
        })(),
      ]);

      if (this.disposed) return;
      loadedModule = mod;
      renderBody();
      void maybeAttachRecordAction();
    })();

    return wrap;
  }
}
