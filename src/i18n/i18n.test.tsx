import React from 'react';
import { describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import {
  DEFAULT_LANGUAGE,
  SUPPORTED_LANGUAGES,
  getAppLanguage,
  resources,
  setAppLanguage,
  t,
} from './index';
import { en } from './locales/en';
import { useSettingsStore } from '../settings/settingsStore';
import { EmptyDocumentState } from '../layout/EmptyDocumentState';

function flattenKeys(obj: Record<string, unknown>, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') {
      out[path] = value;
    } else if (value && typeof value === 'object') {
      Object.assign(out, flattenKeys(value as Record<string, unknown>, path));
    }
  }
  return out;
}

function extractPlaceholders(str: string): string[] {
  const matches = str.match(/\{\{[^}]+\}\}/g) ?? [];
  return Array.from(new Set(matches)).sort();
}

describe('i18n', () => {
  const canonical = flattenKeys(en as unknown as Record<string, unknown>);
  const canonicalKeys = Object.keys(canonical).sort();

  it('registers all supported languages with exact key parity against English', () => {
    for (const lang of SUPPORTED_LANGUAGES) {
      const resource = resources[lang.code]?.translation;
      expect(resource, `Missing resource for ${lang.code}`).toBeDefined();

      const flat = flattenKeys(resource as unknown as Record<string, unknown>);
      const keys = Object.keys(flat).sort();
      expect(keys, `Key mismatch for ${lang.code}`).toEqual(canonicalKeys);
    }
  });

  it('preserves interpolation placeholders across all locales', () => {
    for (const lang of SUPPORTED_LANGUAGES) {
      const flat = flattenKeys(
        resources[lang.code].translation as unknown as Record<string, unknown>,
      );
      for (const key of canonicalKeys) {
        const expected = extractPlaceholders(canonical[key]);
        const actual = extractPlaceholders(flat[key]);
        expect(actual, `Placeholder mismatch in ${lang.code} for key "${key}"`).toEqual(
          expected,
        );
      }
    }
  });

  it('switches language and updates document lang attribute', () => {
    expect(getAppLanguage()).toBe(DEFAULT_LANGUAGE);
    expect(t('settings.title')).toBe('Settings');

    setAppLanguage('fr');
    expect(getAppLanguage()).toBe('fr');
    expect(document.documentElement.lang).toBe('fr');
    expect(t('settings.title')).toBe('Paramètres');

    setAppLanguage('ja');
    expect(getAppLanguage()).toBe('ja');
    expect(t('settings.title')).toBe('設定');
  });

  it('persists language changes through settingsStore and re-renders React components', () => {
    const noop = () => {};
    render(<EmptyDocumentState hasDocuments={true} onCreate={noop} onOpenRecent={noop} />);

    expect(screen.getByText('No document open.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New document' })).toBeInTheDocument();

    act(() => {
      useSettingsStore.getState().updateSettings({ language: 'es' });
    });

    expect(screen.getByText('No hay ningún documento abierto.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nuevo documento' })).toBeInTheDocument();

    act(() => {
      useSettingsStore.getState().updateSettings({ language: 'de' });
    });
    expect(screen.getByText('Kein Dokument geöffnet.')).toBeInTheDocument();

    act(() => {
      useSettingsStore.getState().updateSettings({ language: 'zh-CN' });
    });
    expect(screen.getByText('未打开任何文档。')).toBeInTheDocument();

    act(() => {
      useSettingsStore.getState().updateSettings({ language: 'en' });
    });
  });
});
