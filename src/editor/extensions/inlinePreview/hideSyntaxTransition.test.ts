import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { Awareness } from 'y-protocols/awareness';
import { createEditor } from '../../createEditor';
import { inlineMarkPlugin } from './inlineDecorations';
import { buildInlineDecorations } from './inlineDecorationBuilders';
import { useSettingsStore, DEFAULT_LIVE_PREVIEW } from '../../../settings/settingsStore';

describe('hide syntax when switching modes', () => {
  it('preserves hide syntax after switching to revise and back to write', () => {
    useSettingsStore.getState().updateSettings({
      livePreview: {
        ...DEFAULT_LIVE_PREVIEW,
        hideSyntax: {
          headings: true,
          bold: true,
          italic: true,
          strikethrough: true,
          inlineCode: true,
          links: true,
          images: true,
          checkboxes: true,
          math: true,
          blockquotes: true,
          blockTags: true,
        },
      },
    });

    const ydoc = new Y.Doc();
    const ytext = ydoc.getText('markdown');
    ytext.insert(0, '# Heading\n\nSome **bold** and *italic* text.\n');
    const awareness = new Awareness(ydoc);

    const parent1 = document.createElement('div');
    document.body.appendChild(parent1);

    // 1. Initial write mode
    const handleWrite1 = createEditor(parent1, ytext, awareness, [], undefined, { mode: 'write' });
    const plugin1 = handleWrite1.view.plugin(inlineMarkPlugin);
    expect(plugin1).not.toBeNull();
    expect((plugin1!.decorations as any).size).toBeGreaterThan(0);

    handleWrite1.destroy();
    parent1.remove();

    // 2. Revise mode
    const parent2 = document.createElement('div');
    document.body.appendChild(parent2);
    const handleRevise = createEditor(parent2, ytext, awareness, [], undefined, { mode: 'revise' });
    const pluginRevise = handleRevise.view.plugin(inlineMarkPlugin);
    expect(pluginRevise).not.toBeNull();
    expect((pluginRevise!.decorations as any).size).toBeGreaterThan(0);

    handleRevise.destroy();
    parent2.remove();

    // 3. Back to write mode
    const parent3 = document.createElement('div');
    document.body.appendChild(parent3);
    const handleWrite2 = createEditor(parent3, ytext, awareness, [], undefined, { mode: 'write' });
    const plugin2 = handleWrite2.view.plugin(inlineMarkPlugin);
    expect(plugin2).not.toBeNull();
    expect((plugin2!.decorations as any).size).toBeGreaterThan(0);

    // Verify replacement decorations exist (e.g. hiding ** and *)
    let hasHiddenReplacement = false;
    if (plugin2) {
      const cursor = plugin2.decorations.iter();
      while (cursor.value) {
        if (cursor.value.spec?.widget === undefined && cursor.from !== cursor.to) {
          hasHiddenReplacement = true;
          break;
        }
        cursor.next();
      }
    }
    expect(hasHiddenReplacement).toBe(true);

    handleWrite2.destroy();
    parent3.remove();
  });

  it('builds decorations even when view.visibleRanges is empty', () => {
    const ydoc = new Y.Doc();
    const ytext = ydoc.getText('markdown');
    ytext.insert(0, 'Some **bold** text here.\n');
    const awareness = new Awareness(ydoc);

    const parent = document.createElement('div');
    document.body.appendChild(parent);

    const handle = createEditor(parent, ytext, awareness, [], undefined, { mode: 'write' });
    
    // Mock visibleRanges as empty to simulate unmeasured initial mount state
    const originalVisibleRanges = handle.view.visibleRanges;
    Object.defineProperty(handle.view, 'visibleRanges', {
      get: () => [],
      configurable: true,
    });

    const result = buildInlineDecorations(handle.view);
    expect(result.decorations.size).toBeGreaterThan(0);

    Object.defineProperty(handle.view, 'visibleRanges', {
      get: () => originalVisibleRanges,
      configurable: true,
    });

    handle.destroy();
    parent.remove();
  });
});
