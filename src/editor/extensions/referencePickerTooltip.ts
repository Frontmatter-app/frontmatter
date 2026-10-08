import { EditorState } from '@codemirror/state';
import { EditorView, showTooltip, ViewUpdate } from '@codemirror/view';
import { referencePickerField, setReferencePickerStateEffect } from './referencePickerCore';
import { selectItem } from './referencePickerSearch';
import { referenceContextField, setPickerScopeEffect } from './referenceContext';
import type { PickerScope, ReferencePickerState } from './referencePickerTypes';
import type { ObjectSearchResult } from '../../types';

export const SCOPES: { key: PickerScope; label: string }[] = [
  { key: 'file', label: 'This file' },
  { key: 'folder', label: 'Parent folder' },
  { key: 'workspace', label: 'Workspace' },
];

/** Distinguishes this picker's option ids from anything else on the page. */
let instanceCount = 0;

export function optionId(base: string, index: number): string {
  return `${base}-option-${index}`;
}

/**
 * What a result is called in the list.
 *
 * The indexer names an unnamed block after a content hash — "Code Block
 * afc9ce19" — which distinguishes nothing when several are on screen. The
 * `ref=` the author wrote is the identifier they chose and the one the marker
 * records, so it leads.
 */
export function optionLabel(result: { ref_id?: string; name: string }): string {
  return result.ref_id?.trim() || result.name;
}

/**
 * The `@` dropdown.
 *
 * Built imperatively because a CodeMirror tooltip has to produce its DOM
 * synchronously, but styled entirely from the design system's menu classes and
 * tokens rather than the hand-rolled inline palette this replaces.
 */
export const referencePickerTooltip = showTooltip.compute([referencePickerField], (state: EditorState) => {
  const picker = state.field(referencePickerField);
  if (!picker.active) return null;

  return {
    pos: picker.from,
    above: false,
    strictSide: false,
    arrow: false,
    create(view: EditorView) {
      const base = `cm-reference-picker-${++instanceCount}`;
      const dom = document.createElement('div');
      dom.className = 'ds-menu cm-reference-picker';
      dom.id = base;

      const list = document.createElement('div');
      list.className = 'cm-reference-picker__list';
      list.id = `${base}-list`;
      list.setAttribute('role', 'listbox');
      list.setAttribute('aria-label', 'Matching blocks');

      const status = document.createElement('div');
      status.className = 'ds-menu__label';
      status.setAttribute('role', 'status');
      status.setAttribute('aria-live', 'polite');

      // The footer repeats what the status line announces, so it is decoration
      // for sighted users only.
      const footer = document.createElement('div');
      footer.className = 'cm-reference-picker__footer';
      footer.setAttribute('aria-hidden', 'true');

      dom.appendChild(status);
      dom.appendChild(list);
      dom.appendChild(footer);

      // A screen reader follows the caret, which stays in the editor while the
      // picker is open, so the active option has to be announced from there.
      const content = view.contentDOM;
      content.setAttribute('role', 'combobox');
      content.setAttribute('aria-expanded', 'true');
      content.setAttribute('aria-controls', list.id);
      content.setAttribute('aria-autocomplete', 'list');

      const render = (pState: ReferencePickerState) => {
        const { scope } = view.state.field(referenceContextField);
        renderStatus(status, pState, scope);
        renderFooter(footer, scope, pState);
        renderOptions(list, base, view, pState);

        if (pState.items.length === 0) {
          content.removeAttribute('aria-activedescendant');
        } else {
          const selected = Math.min(pState.selectedIndex, pState.items.length - 1);
          content.setAttribute('aria-activedescendant', optionId(base, selected));
        }
      };

      render(state.field(referencePickerField));

      return {
        dom,

        destroy() {
          for (const attr of [
            'role',
            'aria-expanded',
            'aria-controls',
            'aria-autocomplete',
            'aria-activedescendant',
          ]) {
            content.removeAttribute(attr);
          }
        },
        update(upd: ViewUpdate) {
          const curr = upd.state.field(referencePickerField);
          const prev = upd.startState.field(referencePickerField);
          const scopeChanged =
            upd.state.field(referenceContextField).scope !==
            upd.startState.field(referenceContextField).scope;

          if (
            scopeChanged ||
            curr.items !== prev.items ||
            curr.selectedIndex !== prev.selectedIndex ||
            curr.loading !== prev.loading ||
            curr.query !== prev.query ||
            curr.error !== prev.error
          ) {
            render(curr);
          }
        },
      };
    },
  };
});

/** Asks for the same query again under a different scope. */
export function applyScope(view: EditorView, scope: PickerScope) {
  if (view.state.field(referenceContextField).scope === scope) return;

  view.dispatch({
    effects: [
      setPickerScopeEffect.of(scope),
      setReferencePickerStateEffect.of({ loading: true, items: [], selectedIndex: 0, error: null }),
    ],
  });
}

const SCOPE_LABELS: Record<PickerScope, string> = {
  file: 'This file',
  folder: 'Parent folder',
  workspace: 'Workspace',
};

/**
 * The keys, and which slice of the workspace is being searched.
 *
 * This replaces a row of three radio pills: scope is changed rarely, and it was
 * the largest piece of chrome in a small dropdown.
 */
function renderFooter(el: HTMLElement, scope: PickerScope, pState: ReferencePickerState) {
  const runnable = pState.items.some((result) => result.object_type === 'CodeBlock');
  const keys = ['↵ insert', runnable ? '⌘↵ run' : null, `⇥ ${SCOPE_LABELS[scope]}`].filter(Boolean);
  el.textContent = keys.join('   ');
  el.hidden = pState.items.length === 0;
}

function renderStatus(el: HTMLElement, pState: ReferencePickerState, scope: PickerScope) {
  if (pState.loading) {
    el.textContent = 'Searching…';
    el.hidden = false;
    return;
  }

  if (pState.error) {
    el.textContent = `Search failed: ${pState.error}`;
    el.hidden = false;
    return;
  }

  if (pState.items.length === 0) {
    // Only blocks carrying `ref="…"` are indexed as referenceable, so an empty
    // result is far more often a missing attribute than a missing block.
    el.textContent = pState.query
      ? `No blocks match "${pState.query}". A block is referenceable once it carries a ref="…" attribute.`
      : 'No referenceable blocks in scope. Add ref="…" to a block to reference it.';
    el.hidden = false;
    return;
  }

  const count = `${pState.items.length} result${pState.items.length === 1 ? '' : 's'}`;
  el.textContent = `${SCOPE_LABELS[scope]} · ${count}`;
  el.hidden = false;
}

function renderOptions(
  list: HTMLElement,
  base: string,
  view: EditorView,
  pState: ReferencePickerState,
) {
  list.replaceChildren();
  if (pState.items.length === 0) return;

  const selected = Math.min(pState.selectedIndex, pState.items.length - 1);

  pState.items.forEach((result, idx) => {
    list.appendChild(buildOption(base, view, result, idx, idx === selected));
  });

  list.children[selected]?.scrollIntoView({ block: 'nearest' });
}

function buildOption(
  base: string,
  view: EditorView,
  result: ObjectSearchResult,
  index: number,
  isSelected: boolean,
): HTMLElement {
  const option = document.createElement('div');
  option.className = 'ds-menu__item cm-reference-picker__option';
  option.id = optionId(base, index);
  option.setAttribute('role', 'option');
  option.setAttribute('aria-selected', String(isSelected));
  option.dataset.active = String(isSelected);

  const name = document.createElement('span');
  name.className = 'cm-reference-picker__name';
  name.textContent = optionLabel(result);

  // `ds-menu__shortcut` already pushes itself to the right of a menu row.
  const meta = document.createElement('span');
  meta.className = 'ds-menu__shortcut cm-reference-picker__meta';
  const file = result.document_path.split('/').pop() || result.document_path;
  const kind = result.language || result.object_type.toLowerCase();
  meta.textContent = `${kind} · ${file}`;

  option.appendChild(name);
  option.appendChild(meta);

  option.addEventListener('mousedown', (e) => {
    e.preventDefault();
    selectItem(view, result, 'ref');
  });

  return option;
}
