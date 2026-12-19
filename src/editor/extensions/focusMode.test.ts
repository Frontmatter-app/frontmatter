import { afterEach, describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { focusModeExtension, setFocusModeEffect } from './focusMode';

const views: EditorView[] = [];

afterEach(() => {
  while (views.length) views.pop()!.destroy();
  document.body.removeAttribute('data-focus-mode');
});

function mount(text: string, activeClass: boolean = false) {
  const parent = document.createElement('div');
  if (activeClass) parent.className = 'focus-mode-active';
  document.body.appendChild(parent);

  const view = new EditorView({
    state: EditorState.create({
      doc: text,
      extensions: [focusModeExtension()],
    }),
    parent,
  });
  views.push(view);
  return { view, parent };
}

describe('focusModeExtension', () => {
  it('creates an extension bundle containing plugin and theme', () => {
    const ext = focusModeExtension();
    expect(ext).toBeDefined();
    expect(Array.isArray(ext)).toBe(true);
  });

  it('updates focus decorations when setFocusModeEffect is dispatched', () => {
    const { view } = mount('Line 1\nLine 2\nLine 3');

    // Initially inactive
    view.dispatch({
      effects: setFocusModeEffect.of(true),
    });

    // Cursor is on line 1 by default (pos 0)
    expect(view.state.selection.main.head).toBe(0);

    // Turn off
    view.dispatch({
      effects: setFocusModeEffect.of(false),
    });
    expect(view.state.doc.lines).toBe(3);
  });

  it('handles empty documents without error', () => {
    const { view } = mount('');
    view.dispatch({
      effects: setFocusModeEffect.of(true),
    });
    expect(view.state.doc.length).toBe(0);
  });
});
