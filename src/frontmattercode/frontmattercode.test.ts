import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { ensureSyntaxTree } from '@codemirror/language';
import {
  buildFrontmatterCodeFiles,
  isHiddenBackgroundFile,
  normalizeSafeFolder,
  parseBlockFenceInfo,
  parseFrontmatterCodeBlock,
  updateSandboxBlockOption,
} from './parseBlock';
import { createMemoryFolderPort } from './folderPort';
import { frontmatterCodeExtension } from './frontmatterCodeExtension';
import { computeDemoHash, generateCallerWorkflowYaml } from './recordWorkflow';
import { inlinePreviewPlugin } from '../editor/extensions/inlinePreview';

describe('frontmattercode block parsing', () => {
  it('parses bare folder syntax', () => {
    expect(parseBlockFenceInfo('sandbox demos/counter')).toEqual({
      folder: 'demos/counter',
    });
    expect(parseBlockFenceInfo('play demos/counter')).toEqual({
      folder: 'demos/counter',
    });
    expect(parseBlockFenceInfo('sandbox')).toEqual({ folder: null });
    expect(parseBlockFenceInfo('mermaid')).toBeNull();
  });

  it('rejects path traversal and absolute paths', () => {
    expect(normalizeSafeFolder('../secrets')).toBeNull();
    expect(normalizeSafeFolder('demos/../../etc')).toBeNull();
    expect(normalizeSafeFolder('/etc/passwd')).toBeNull();
    expect(normalizeSafeFolder('demos/counter/')).toBe('demos/counter');
  });

  it('parses block options including preview-only and hidden files', () => {
    const spec = parseFrontmatterCodeBlock(
      'sandbox demos/counter',
      [
        'preview-only: true',
        'theme: minimal',
        'height: 420',
        'hidden: setup.js, utils.js',
        'highlight: 4, 14-16',
        'preview: video',
        'browser: chrome-canary',
        'flags: --enable-experimental-web-platform-features',
        'requires: anchor-name: --pin, position-anchor: --pin',
        'active: main.js',
        'console: open',
      ].join('\n'),
    );

    expect(spec).toEqual({
      folder: 'demos/counter',
      layout: 'preview',
      theme: 'minimal',
      height: 420,
      hidden: ['setup.js', 'utils.js'],
      highlightLines: [4, 14, 15, 16],
      previewMode: 'video',
      browser: 'chrome-canary',
      flags: ['--enable-experimental-web-platform-features'],
      requires: ['anchor-name: --pin', 'position-anchor: --pin'],
      activeFile: 'main.js',
      console: 'open',
      inlineFiles: {},
    });
  });

  it('parses inline multi-file sections when no folder is provided', () => {
    const spec = parseFrontmatterCodeBlock(
      'sandbox',
      [
        'layout: split',
        '// --- index.html ---',
        '<button id="b">0</button>',
        '// --- main.js ---',
        'console.log("hi");',
      ].join('\n'),
    );

    expect(spec?.folder).toBeNull();
    expect(spec?.layout).toBe('split');
    expect(spec?.inlineFiles['index.html']).toContain('<button id="b">0</button>');
    expect(spec?.inlineFiles['main.js']).toContain('console.log("hi");');
  });

  it('marks underscore-prefixed and listed files as hidden background files', () => {
    const meta = { hidden: ['setup.js'], readOnly: ['index.html'] };
    expect(isHiddenBackgroundFile('_helpers.js', meta, [])).toBe(true);
    expect(isHiddenBackgroundFile('setup.js', meta, [])).toBe(true);
    expect(isHiddenBackgroundFile('runtime.js', meta, ['runtime.js'])).toBe(true);
    expect(isHiddenBackgroundFile('main.js', meta, [])).toBe(false);

    const files = buildFrontmatterCodeFiles(
      {
        'index.html': '<div></div>',
        'main.js': 'export {};',
        '_helpers.js': 'export const x = 1;',
      },
      meta,
      [],
    );

    expect(files['index.html']).toEqual({ code: '<div></div>', readOnly: true });
    expect(files['main.js']).toEqual({ code: 'export {};' });
    expect(files['_helpers.js']).toEqual({ code: 'export const x = 1;', hidden: true });
  });
});

describe('createMemoryFolderPort', () => {
  it('scaffolds, reads, and writes demo files', async () => {
    const port = createMemoryFolderPort();
    expect(await port.exists('demos/counter')).toBe(false);

    const scaffolded = await port.scaffoldDemo('demos/counter');
    expect(await port.exists('demos/counter')).toBe(true);
    expect(scaffolded.meta.title).toBe('Counter');
    expect(scaffolded.files['index.html']).toBeDefined();
    expect(scaffolded.files['_helpers.js']).toBeDefined();

    await port.writeFile('demos/counter', 'main.js', 'console.log("updated");');
    const reread = await port.readFolder('demos/counter');
    expect(reread.files['main.js']).toBe('console.log("updated");');
  });
});

describe('frontmatterCodeExtension with inlinePreview', () => {
  it('replaces all frontmattercode blocks outside the cursor without colliding with inlinePreview', () => {
    const doc = [
      '# Tutorial',
      '',
      '```sandbox demos/01-basic-theme',
      'layout: split',
      '```',
      '',
      'Middle paragraph.',
      '',
      '```play demos/02-passing-data',
      'layout: preview',
      '```',
    ].join('\n');

    const parent = document.createElement('div');
    document.body.appendChild(parent);

    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc,
        selection: { anchor: 0 },
        extensions: [
          markdown({ base: markdownLanguage }),
          inlinePreviewPlugin,
          frontmatterCodeExtension({
            documentPath: '/docs/react-usecontext.md',
            port: createMemoryFolderPort(),
          }),
        ],
      }),
    });

    try {
      ensureSyntaxTree(view.state, doc.length, 5000);
      view.dispatch({});
      const widgets = parent.querySelectorAll('.cm-fmcode-preview');
      expect(widgets.length).toBe(2);
    } finally {
      view.destroy();
      parent.remove();
    }
  });
});

describe('recordWorkflow helpers', () => {
  it('generates the reusable GitHub Actions caller workflow', () => {
    const yaml = generateCallerWorkflowYaml();
    expect(yaml).toContain('Frontmatter-app/frontmattercode/.github/workflows/record-sandbox.yml@main');
    expect(yaml).toContain('workflow_dispatch:');
    expect(yaml).toContain('contents: write');
  });

  it('computes deterministic demo hashes that change with files or options', () => {
    const base = computeDemoHash({ 'index.html': '<div>a</div>' }, { browser: 'chromium' });
    const same = computeDemoHash({ 'index.html': '<div>a</div>' }, { browser: 'chromium' });
    const diffFile = computeDemoHash({ 'index.html': '<div>b</div>' }, { browser: 'chromium' });
    const diffBrowser = computeDemoHash({ 'index.html': '<div>a</div>' }, { browser: 'firefox' });

    expect(base).toBe(same);
    expect(base).not.toBe(diffFile);
    expect(base).not.toBe(diffBrowser);
  });
});

describe('updateSandboxBlockOption', () => {
  it('inserts, updates, and removes options without disturbing other lines', () => {
    const raw = ['```sandbox demos/counter', 'layout: split', 'active: App.jsx', '```'].join('\n');

    const updated = updateSandboxBlockOption(raw, 'layout', 'preview');
    expect(updated).toContain('layout: preview');
    expect(updated).toContain('active: App.jsx');

    const inserted = updateSandboxBlockOption(updated, 'browser-version', 'nightly');
    expect(inserted).toContain('browser-version: nightly');

    const removed = updateSandboxBlockOption(inserted, 'layout', null);
    expect(removed).not.toContain('layout:');
    expect(removed).toContain('active: App.jsx');
  });
});
