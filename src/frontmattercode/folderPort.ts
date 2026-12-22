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

/**
 * Real filesystem adapter backed by dedicated workspace-scoped Rust IPC
 * commands (`sandbox_folder_exists`, `sandbox_read_folder`, `sandbox_write_file`).
 * Works across macOS, Windows, and Linux regardless of drive or path, without
 * relying on `plugin-fs` glob scopes.
 */
export function createTauriFolderPort(documentPath: string): FrontmatterCodeFolderPort {
  const docDir = dirName(documentPath);

  return {
    async exists(folder) {
      const { invoke } = await import('../ipc/invoke');
      return invoke('sandbox_folder_exists', { docDir, folder });
    },

    async readFolder(folder) {
      const { invoke } = await import('../ipc/invoke');
      const entries = await invoke('sandbox_read_folder', { docDir, folder });
      const files: Record<string, string> = {};
      let rawMeta: string | undefined;

      for (const [name, content] of Object.entries(entries)) {
        if (name === 'meta.json') {
          rawMeta = content;
        } else {
          files[name] = content;
        }
      }

      return { meta: parseMetaJson(rawMeta), files };
    },

    async writeFile(folder, fileName, content) {
      const { invoke } = await import('../ipc/invoke');
      await invoke('sandbox_write_file', { docDir, folder, fileName, content });
    },

    async scaffoldDemo(folder, title) {
      const { invoke } = await import('../ipc/invoke');
      const starter = createStarterDemoFiles(title ?? folderTitleFromPath(folder));

      await invoke('sandbox_write_file', {
        docDir,
        folder,
        fileName: 'meta.json',
        content: JSON.stringify(starter.meta, null, 2) + '\n',
      });
      for (const [name, content] of Object.entries(starter.files)) {
        await invoke('sandbox_write_file', {
          docDir,
          folder,
          fileName: name,
          content,
        });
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
