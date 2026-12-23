import { describe, expect, it } from 'vitest';
import {
  SETTINGS_NAV,
  findCategory,
  flattenCategories,
  resolveActiveCategory,
  searchSettingsNav,
  visibleSettingsNav,
} from './settingsNav';

describe('settings navigation spec', () => {
  it('gives every category a unique id', () => {
    const ids = flattenCategories(SETTINGS_NAV).map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('gives every category a label, description and icon', () => {
    for (const category of flattenCategories(SETTINGS_NAV)) {
      expect(category.label.length).toBeGreaterThan(0);
      expect(category.description.length).toBeGreaterThan(0);
      expect(category.icon).toBeTruthy();
    }
  });

  it('never leaves a group empty', () => {
    for (const group of SETTINGS_NAV) {
      expect(group.categories.length).toBeGreaterThan(0);
    }
  });
});

describe('visibleSettingsNav', () => {
  it('returns all shipped navigation groups', () => {
    expect(visibleSettingsNav(SETTINGS_NAV)).toEqual(SETTINGS_NAV);
  });

  it('drops a group when it has no categories', () => {
    const groups = [{ id: 'empty', label: 'Empty', categories: [] }];
    expect(visibleSettingsNav(groups)).toEqual([]);
  });
});

describe('searchSettingsNav', () => {
  it('leaves the navigation untouched for an empty query', () => {
    expect(searchSettingsNav(SETTINGS_NAV, '')).toEqual(SETTINGS_NAV);
    expect(searchSettingsNav(SETTINGS_NAV, '   ')).toEqual(SETTINGS_NAV);
  });

  it('matches on the label', () => {
    const results = flattenCategories(searchSettingsNav(SETTINGS_NAV, 'Version Control'));
    expect(results.map((c) => c.id)).toContain('versionControl');
  });

  it('matches on keywords that are not in the label', () => {
    // "katex" appears only in the Live Preview keywords.
    const results = flattenCategories(searchSettingsNav(SETTINGS_NAV, 'katex'));
    expect(results.map((c) => c.id)).toEqual(['preview']);
  });

  it('matches on the description', () => {
    const results = flattenCategories(searchSettingsNav(SETTINGS_NAV, 'remotes'));
    expect(results.map((c) => c.id)).toContain('versionControl');
  });

  it('is case insensitive and ignores surrounding space', () => {
    expect(flattenCategories(searchSettingsNav(SETTINGS_NAV, '  GIT  ')).length).toBeGreaterThan(0);
  });

  it('accepts both spellings of colour', () => {
    expect(flattenCategories(searchSettingsNav(SETTINGS_NAV, 'color')).map((c) => c.id))
      .toContain('appearance');
    expect(flattenCategories(searchSettingsNav(SETTINGS_NAV, 'colour')).map((c) => c.id))
      .toContain('appearance');
  });

  it('returns nothing for a query that matches nothing', () => {
    expect(searchSettingsNav(SETTINGS_NAV, 'zzzznotasetting')).toEqual([]);
  });
});

describe('resolveActiveCategory', () => {
  it('keeps the requested category when it is available', () => {
    expect(resolveActiveCategory(SETTINGS_NAV, 'editor')).toBe('editor');
  });

  it('falls back to the first category when the request was filtered away', () => {
    const filtered = searchSettingsNav(SETTINGS_NAV, 'remotes');
    expect(resolveActiveCategory(filtered, 'editor')).toBe('versionControl');
  });

  it('falls back when the stored category is not available', () => {
    expect(resolveActiveCategory(SETTINGS_NAV, 'no-such-category')).toBe('editor');
  });

  it('returns undefined when nothing is available', () => {
    expect(resolveActiveCategory([], 'general')).toBeUndefined();
  });
});
