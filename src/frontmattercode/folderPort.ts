import type {
  FrontmatterCodeFolderPort,
  FrontmatterCodeLoadedFolder,
  FrontmatterCodeMeta,
} from './types';

function dirName(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  return idx === -1 ? '' : normalized.slice(0, idx);
}

function joinPath(base: string, rel: string): string {
  if (!base) return rel;
  return `${base.replace(/\/+$/, '')}/${rel.replace(/^\/+/, '')}`;
}

export function folderTitleFromPath(folder: string): string {
  const seg = folder.split('/').filter(Boolean).pop() ?? 'Demo';
  return seg
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

export function createStarterDemoFiles(title: string): {
  meta: FrontmatterCodeMeta;
  files: Record<string, string>;
} {
  const meta: FrontmatterCodeMeta = {
    title,
    activeFile: 'main.js',
    hidden: ['_helpers.js'],
    layout: 'split',
    height: 360,
  };

  const files: Record<string, string> = {
    'index.html': `<main class="card">
  <h2>${title}</h2>
  <button id="count" type="button">Count: 0</button>
</main>
<script type="module" src="./main.js"></script>
`,
    'style.css': `body {
  margin: 0;
  min-height: 100vh;
  display: grid;
  place-items: center;
  font-family: system-ui, sans-serif;
  background: #f6f8fa;
  color: #24292f;
}

.card {
  padding: 24px 28px;
  border-radius: 10px;
  background: #ffffff;
  border: 1px solid #d0d7de;
  text-align: center;
}

button {
  margin-top: 12px;
  padding: 8px 16px;
  border-radius: 6px;
  border: none;
  background: #0969da;
  color: #fff;
  font-weight: 600;
  cursor: pointer;
}
`,
    'main.js': `import { formatCount } from './_helpers.js';

const button = document.getElementById('count');
let count = 0;

button?.addEventListener('click', () => {
  count += 1;
  button.textContent = formatCount(count);
});
`,
    '_helpers.js': `// Hidden background helper — runs in the preview without cluttering tabs.
export function formatCount(value) {
  return \`Count: \${value}\`;
}
`,
  };

  return { meta, files };
}

function parseMetaJson(raw: string | undefined): FrontmatterCodeMeta {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as FrontmatterCodeMeta) : {};
  } catch {
    return {};
  }
}

function isAbsolutePath(filePath: string): boolean {
  return filePath.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(filePath);
}

async function resolveBaseDir(documentPath: string): Promise<string> {
  const relDir = dirName(documentPath);
  if (documentPath && isAbsolutePath(documentPath)) {
    return relDir;
  }

  try {
    const { invoke } = await import('../ipc/invoke');
    const workspace =
      (await invoke('get_window_workspace', {})) ??
      (await invoke('get_last_workspace', {}));
    if (workspace) {
      return relDir ? joinPath(workspace, relDir) : workspace;
    }
  } catch {
    // Non-Tauri environment (tests/web preview).
  }

  return relDir;
}

const textDecoder = new TextDecoder();
const textEncoder = new TextEncoder();

/**
 * Real filesystem adapter backed by `@tauri-apps/plugin-fs` using the binary
 * `readFile`/`writeFile` APIs permitted by `src-tauri/capabilities`.
 */
export function createTauriFolderPort(documentPath: string): FrontmatterCodeFolderPort {
  let baseDirPromise: Promise<string> | null = null;
  const getBaseDir = () => {
    if (!baseDirPromise) {
      baseDirPromise = resolveBaseDir(documentPath);
    }
    return baseDirPromise;
  };

  const resolveAbs = async (folder: string) => {
    const baseDir = await getBaseDir();
    return baseDir ? joinPath(baseDir, folder) : '';
  };

  return {
    async exists(folder) {
      const target = await resolveAbs(folder);
      if (!target) return false;
      const fs = await import('@tauri-apps/plugin-fs');
      return fs.exists(target);
    },

    async readFolder(folder) {
      const target = await resolveAbs(folder);
      if (!target) {
        throw new Error(`Cannot resolve workspace path for ${folder}`);
      }
      const fs = await import('@tauri-apps/plugin-fs');
      const entries = await fs.readDir(target);
      const files: Record<string, string> = {};
      let rawMeta: string | undefined;

      for (const entry of entries) {
        if (!entry.isFile || !entry.name) continue;
        const bytes = await fs.readFile(joinPath(target, entry.name));
        const content = textDecoder.decode(bytes);
        if (entry.name === 'meta.json') {
          rawMeta = content;
        } else {
          files[entry.name] = content;
        }
      }

      return { meta: parseMetaJson(rawMeta), files };
    },

    async writeFile(folder, fileName, content) {
      const target = await resolveAbs(folder);
      if (!target) return;
      const fs = await import('@tauri-apps/plugin-fs');
      await fs.mkdir(target, { recursive: true });
      await fs.writeFile(joinPath(target, fileName), textEncoder.encode(content));
    },

    async scaffoldDemo(folder, title) {
      const target = await resolveAbs(folder);
      if (!target) {
        throw new Error(`Cannot resolve workspace path for ${folder}`);
      }
      const fs = await import('@tauri-apps/plugin-fs');
      const starter = createStarterDemoFiles(title ?? folderTitleFromPath(folder));

      await fs.mkdir(target, { recursive: true });
      await fs.writeFile(
        joinPath(target, 'meta.json'),
        textEncoder.encode(JSON.stringify(starter.meta, null, 2) + '\n'),
      );
      for (const [name, content] of Object.entries(starter.files)) {
        await fs.writeFile(joinPath(target, name), textEncoder.encode(content));
      }

      return starter;
    },
  };
}

/**
 * In-memory fake adapter for unit tests and browser previews without disk access.
 */
export function createMemoryFolderPort(
  initial: Record<string, FrontmatterCodeLoadedFolder> = {},
): FrontmatterCodeFolderPort {
  const store = new Map<string, FrontmatterCodeLoadedFolder>();
  for (const [key, value] of Object.entries(initial)) {
    store.set(key, {
      meta: { ...value.meta },
      files: { ...value.files },
    });
  }

  return {
    async exists(folder) {
      return store.has(folder);
    },

    async readFolder(folder) {
      const entry = store.get(folder);
      if (!entry) {
        throw new Error(`Demo folder not found: ${folder}`);
      }
      return {
        meta: { ...entry.meta },
        files: { ...entry.files },
      };
    },

    async writeFile(folder, fileName, content) {
      const existing = store.get(folder) ?? { meta: {}, files: {} };
      if (fileName === 'meta.json') {
        existing.meta = parseMetaJson(content);
      } else {
        existing.files[fileName] = content;
      }
      store.set(folder, existing);
    },

    async scaffoldDemo(folder, title) {
      const starter = createStarterDemoFiles(title ?? folderTitleFromPath(folder));
      store.set(folder, {
        meta: { ...starter.meta },
        files: { ...starter.files },
      });
      return starter;
    },
  };
}
