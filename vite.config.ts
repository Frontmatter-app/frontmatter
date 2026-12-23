/// <reference types="vitest" />
import react from '@vitejs/plugin-react';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { defineConfig, type Plugin } from 'vite';

const VIRTUAL_FMCODE_ID = 'virtual:frontmattercode-react';
const RESOLVED_VIRTUAL_FMCODE_ID = '\0' + VIRTUAL_FMCODE_ID;

/**
 * Exposes `@frontmattercode/react` as an optional lazy-loaded virtual module.
 * - Uses `node_modules/@frontmattercode/react` if installed.
 * - Falls back to a local build at `~/Documents/codeframe/packages/react/dist`.
 * - Exports `Codeframe: null` otherwise so builds and CI stay clean.
 */
function frontmatterCodeVirtualPlugin(): Plugin {
  const localDist = path.join(os.homedir(), 'Documents/codeframe/packages/react/dist');
  const localEntry = path.join(localDist, 'index.js');
  const localStyles = path.join(localDist, 'styles.css');
  const pkgEntry = path.resolve(__dirname, 'node_modules/@frontmattercode/react');

  return {
    name: 'frontmatter-code-optional',
    resolveId(id) {
      if (id === VIRTUAL_FMCODE_ID) return RESOLVED_VIRTUAL_FMCODE_ID;
      return null;
    },
    load(id) {
      if (id !== RESOLVED_VIRTUAL_FMCODE_ID) return null;

      if (fs.existsSync(pkgEntry)) {
        return `export { FrontmatterCode as Playground } from '@frontmattercode/react';\nimport '@frontmattercode/react/styles.css';\n`;
      }

      if (fs.existsSync(localEntry)) {
        const entryImport = JSON.stringify(localEntry);
        const stylesImport = fs.existsSync(localStyles)
          ? `import ${JSON.stringify(localStyles)};\n`
          : '';
        return `export { FrontmatterCode as Playground } from ${entryImport};\n${stylesImport}`;
      }

      return `export const Playground = null;\n`;
    },
  };
}

export default defineConfig(() => {
  return {
    test: {
      // The shell manifest imports real React components, which reach DOM APIs
      // at module scope. This is a desktop app; a DOM is the honest baseline.
      environment: 'jsdom',
      setupFiles: ['./src/test-setup.ts'],
      testTimeout: 15000,
      include: ['src/**/*.{test,spec}.{ts,tsx}'],
      // The registry contract test enumerates feature directories from disk, so
      // tests must run from the repository root.
      root: __dirname,
    },
    define: {
      "process.env.IS_PREACT": JSON.stringify("false"),
    },
    plugins: [react(), frontmatterCodeVirtualPlugin()],
    build: {
      rollupOptions: {
        output: {
          // The app shipped as one 3.6 MB chunk, so any change invalidated the
          // whole download. Splitting the large, rarely-changing dependencies
          // lets the browser cache them across releases.
          manualChunks: {
            react: ['react', 'react-dom'],
            codemirror: [
              '@codemirror/view',
              '@codemirror/state',
              '@codemirror/commands',
              '@codemirror/language',
              '@codemirror/search',
              '@codemirror/lang-markdown',
            ],
            // y-protocols exposes no root entry, only subpaths, so it is left
            // for Rollup to place alongside its importers.
            yjs: ['yjs', 'y-codemirror.next'],
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
      fs: {
        allow: [
          __dirname,
          ...(fs.existsSync(path.join(os.homedir(), 'Documents/codeframe/packages/react/dist'))
            ? [path.join(os.homedir(), 'Documents/codeframe/packages/react/dist')]
            : []),
        ],
      },
    },
  };
});
