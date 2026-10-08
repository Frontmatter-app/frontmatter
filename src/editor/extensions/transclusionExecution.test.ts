import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('../../filesystem/tauriCommands', () => ({ invoke: (...args: any[]) => invoke(...args) }));

import {
  __resetLanguageCatalog,
  canonicalLanguage,
  languageCatalog,
  type LanguageInfo,
} from './transclusionExecution';

const CATALOG: LanguageInfo[] = [
  { id: 'python', aliases: ['py', 'python3'], extension: 'py', kind: 'interpret', executables: ['python3'] },
  { id: 'javascript', aliases: ['js', 'node'], extension: 'js', kind: 'interpret', executables: ['node'] },
  { id: 'go', aliases: ['golang'], extension: 'go', kind: 'runner', executables: ['go'] },
];

beforeEach(() => {
  invoke.mockReset();
  __resetLanguageCatalog();
});

afterEach(() => {
  __resetLanguageCatalog();
});

describe('canonicalLanguage', () => {
  it('passes through a canonical id', () => {
    expect(canonicalLanguage('python', CATALOG)).toBe('python');
  });

  it('resolves an alias to its canonical id', () => {
    expect(canonicalLanguage('py', CATALOG)).toBe('python');
    expect(canonicalLanguage('node', CATALOG)).toBe('javascript');
    expect(canonicalLanguage('golang', CATALOG)).toBe('go');
  });

  it('ignores case and surrounding whitespace', () => {
    expect(canonicalLanguage('  PYTHON3 ', CATALOG)).toBe('python');
  });

  it('rejects a language the catalog does not list', () => {
    // Previously an unknown language fell through to a content-based guess and
    // ran under whichever runtime was marked default.
    expect(canonicalLanguage('brainfuck', CATALOG)).toBeNull();
  });

  it('treats a blank or plain-text fence as no language', () => {
    expect(canonicalLanguage('', CATALOG)).toBeNull();
    expect(canonicalLanguage('   ', CATALOG)).toBeNull();
    expect(canonicalLanguage(undefined, CATALOG)).toBeNull();
    expect(canonicalLanguage('text', CATALOG)).toBeNull();
  });

  it('does not mistake fence attributes for a language', () => {
    // A fence like ```python chain=setup can leave attributes in this slot.
    expect(canonicalLanguage('chain=setup', CATALOG)).toBeNull();
    expect(canonicalLanguage('session=analysis', CATALOG)).toBeNull();
  });

  it('resolves nothing against an empty catalog', () => {
    expect(canonicalLanguage('python', [])).toBeNull();
  });
});

describe('languageCatalog', () => {
  it('asks Rust for the catalog rather than keeping its own copy', async () => {
    invoke.mockResolvedValue(CATALOG);

    await expect(languageCatalog()).resolves.toEqual(CATALOG);
    expect(invoke).toHaveBeenCalledWith('list_languages');
  });

  it('fetches once and reuses the result', async () => {
    invoke.mockResolvedValue(CATALOG);

    await Promise.all([languageCatalog(), languageCatalog(), languageCatalog()]);

    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('does not cache a failure, so a later call can retry', async () => {
    invoke.mockRejectedValueOnce(new Error('bridge down'));
    await expect(languageCatalog()).rejects.toThrow('bridge down');

    invoke.mockResolvedValueOnce(CATALOG);
    await expect(languageCatalog()).resolves.toEqual(CATALOG);
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('can be seeded and cleared for a workspace change', async () => {
    __resetLanguageCatalog(CATALOG);

    await expect(languageCatalog()).resolves.toEqual(CATALOG);
    expect(invoke).not.toHaveBeenCalled();
  });
});
