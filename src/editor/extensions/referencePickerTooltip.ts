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
        renderStatus(status, pState, scope, view);
        renderFooter(footer, pState);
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
        mount() {
          dom.parentElement?.classList.add('cm-tooltip--reference-picker');
        },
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

function renderTypeIcon(type: string): HTMLElement {
  const container = document.createElement('span');
  container.className = 'cm-reference-picker__icon-box';
  container.setAttribute('aria-hidden', 'true');

  const lower = (type || '').toLowerCase();
  let svg = '';

  if (lower.includes('table')) {
    svg = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v18"/><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M3 15h18"/></svg>';
  } else if (lower.includes('diagram') || lower.includes('mermaid')) {
    svg = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="7" height="7" x="3" y="3" rx="1"/><path d="M6.5 10v4a2 2 0 0 0 2 2h5"/><rect width="7" height="7" x="14" y="14" rx="1"/></svg>';
  } else if (lower.includes('math')) {
    svg = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h16v3"/><path d="M4 4l10 8-10 8h16v-3"/></svg>';
  } else if (lower.includes('image')) {
    svg = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>';
  } else {
    svg = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>';
  }

  container.innerHTML = svg;
  return container;
}

function renderFooter(el: HTMLElement, pState: ReferencePickerState) {
  el.replaceChildren();
  if (pState.items.length === 0) {
    el.hidden = true;
    return;
  }
  el.hidden = false;

  const shortcuts = [
    { key: '↵', label: 'Insert' },
    { key: '↑↓', label: 'Navigate' },
    { key: '⇥', label: 'Scope' },
    { key: 'esc', label: 'Close' },
  ];

  for (const item of shortcuts) {
    const hint = document.createElement('span');
    hint.className = 'cm-reference-picker__hint';

    const kbd = document.createElement('kbd');
    kbd.className = 'cm-reference-picker__kbd';
    kbd.textContent = item.key;

    const lbl = document.createElement('span');
    lbl.className = 'cm-reference-picker__hint-label';
    lbl.textContent = item.label;

    hint.appendChild(kbd);
    hint.appendChild(lbl);
    el.appendChild(hint);
  }
}

function renderStatus(
  el: HTMLElement,
  pState: ReferencePickerState,
  scope: PickerScope,
  view: EditorView,
) {
  el.replaceChildren();

  if (pState.loading) {
    el.className = 'cm-reference-picker__status';
    el.textContent = 'Searching references…';
    el.hidden = false;
    return;
  }

  if (pState.error) {
    el.className = 'cm-reference-picker__status cm-reference-picker__status--error';
    el.textContent = `Search failed: ${pState.error}`;
    el.hidden = false;
    return;
  }

  if (pState.items.length === 0) {
    el.className = 'cm-reference-picker__empty';
    el.hidden = false;

    const icon = document.createElement('div');
    icon.className = 'cm-reference-picker__empty-icon';
    icon.innerHTML =
      '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/><path d="M8 11h6"/></svg>';

    const title = document.createElement('div');
    title.className = 'cm-reference-picker__empty-title';
    title.textContent = pState.query ? `No references matching "${pState.query}"` : 'No references in scope';

    const hint = document.createElement('div');
    hint.className = 'cm-reference-picker__empty-hint';
    hint.innerHTML = 'Add <code>{ref="my-name"}</code> to a table, math block, or diagram to reference it.';

    el.appendChild(icon);
    el.appendChild(title);
    el.appendChild(hint);
    return;
  }

  el.className = 'cm-reference-picker__header';
  el.hidden = false;

  const titleBox = document.createElement('div');
  titleBox.className = 'cm-reference-picker__title';
  titleBox.innerHTML =
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8"/></svg> <span>Reference</span>';

  const scopesBox = document.createElement('div');
  scopesBox.className = 'cm-reference-picker__scopes';

  for (const s of SCOPES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `cm-reference-picker__scope-btn${s.key === scope ? ' cm-reference-picker__scope-btn--active' : ''}`;
    btn.textContent = s.label;
    btn.title = `Filter by ${s.label} (Tab)`;
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      applyScope(view, s.key);
    });
    scopesBox.appendChild(btn);
  }

  const countBadge = document.createElement('span');
  countBadge.className = 'cm-reference-picker__count';
  countBadge.textContent = `${pState.items.length}`;

  el.appendChild(titleBox);
  el.appendChild(scopesBox);
  el.appendChild(countBadge);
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

  const selectedEl = list.children[selected] as HTMLElement | undefined;
  if (selectedEl && typeof selectedEl.scrollIntoView === 'function') {
    selectedEl.scrollIntoView({ block: 'nearest' });
  }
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

  const icon = renderTypeIcon(result.object_type);

  const body = document.createElement('div');
  body.className = 'cm-reference-picker__body';

  const name = document.createElement('span');
  name.className = 'cm-reference-picker__name';
  name.textContent = optionLabel(result);
  body.appendChild(name);

  if (result.name && result.name !== result.ref_id && !result.name.startsWith('Code Block')) {
    const sub = document.createElement('span');
    sub.className = 'cm-reference-picker__sub';
    sub.textContent = result.name;
    body.appendChild(sub);
  }

  const meta = document.createElement('span');
  meta.className = 'ds-menu__shortcut cm-reference-picker__meta';

  const badge = document.createElement('span');
  badge.className = 'cm-reference-picker__badge';
  badge.textContent = result.object_type;

  const file = result.document_path.split('/').pop() || result.document_path;
  const fileEl = document.createElement('span');
  fileEl.className = 'cm-reference-picker__file';
  fileEl.textContent = file;

  meta.appendChild(badge);
  meta.appendChild(fileEl);

  option.appendChild(icon);
  option.appendChild(body);
  option.appendChild(meta);

  option.addEventListener('mousedown', (e) => {
    e.preventDefault();
    selectItem(view, result, 'ref');
  });

  return option;
}
