import React, { useCallback, useEffect, useState } from 'react';
import { Terminal, ShieldCheck, ShieldAlert, Search } from 'lucide-react';
import { invoke } from '../../../filesystem/tauriCommands';
import { RuntimeListItem } from '../../../types';
import { DsButton, DsInput, DsSurface } from '../../../design/components';

interface CodeSettingsProps {
  matches: (label: string, desc: string, key?: string) => boolean;
}

interface DetectedRuntime {
  language: string;
  executable_path: string;
}

interface LanguageInfo {
  id: string;
  aliases: string[];
  extension: string;
  kind: string;
  executables: string[];
}

export function CodeSettings({ matches }: CodeSettingsProps) {
  const [runtimes, setRuntimes] = useState<RuntimeListItem[]>([]);
  const [languages, setLanguages] = useState<LanguageInfo[]>([]);
  const [trusted, setTrusted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [detecting, setDetecting] = useState(false);
  const [newLanguage, setNewLanguage] = useState('');
  const [newPath, setNewPath] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [installed, catalog, isTrusted] = await Promise.all([
        invoke('list_runtimes'),
        invoke('list_languages'),
        invoke('is_workspace_trusted'),
      ]);
      setRuntimes(installed as RuntimeListItem[]);
      setLanguages(catalog as LanguageInfo[]);
      setTrusted(isTrusted as boolean);
    } catch (e: any) {
      setError(e?.message || 'Failed to load code execution settings');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (work: () => Promise<unknown>, failure: string) => {
    setError(null);
    setNotice(null);
    try {
      await work();
      await load();
    } catch (e: any) {
      setError(e?.message || (typeof e === 'string' ? e : failure));
    }
  };

  const addRuntime = () =>
    act(async () => {
      if (!newLanguage.trim() || !newPath.trim()) return;
      await invoke('add_runtime', {
        language: newLanguage.trim(),
        executablePath: newPath.trim(),
        runtimeType: 'system',
      });
      setNewLanguage('');
      setNewPath('');
    }, 'Failed to add runtime');

  // Removal is keyed by the row's id. It used to send `{ language }` to a
  // command taking `runtimeId`, so the call was rejected and Remove had never
  // worked; the typed IPC layer now rejects that mismatch at compile time.
  const removeRuntime = (runtimeId: string) =>
    act(() => invoke('remove_runtime', { runtimeId }), 'Failed to remove runtime');

  const setDefault = (language: string, executablePath: string) =>
    act(() => invoke('set_default_runtime', { language, executablePath }), 'Failed to set default');

  /** Fills the empty list from what is already installed on this machine. */
  const detect = async () => {
    setDetecting(true);
    setError(null);
    setNotice(null);
    try {
      const found = (await invoke('detect_runtimes')) as DetectedRuntime[];
      const known = new Set(runtimes.map((r) => r.language));
      const missing = found.filter((f) => !known.has(f.language));

      for (const runtime of missing) {
        await invoke('add_runtime', {
          language: runtime.language,
          executablePath: runtime.executable_path,
          runtimeType: 'system',
        });
      }

      setNotice(
        missing.length === 0
          ? `Found ${found.length} runtime${found.length === 1 ? '' : 's'}, all already configured.`
          : `Added ${missing.length} runtime${missing.length === 1 ? '' : 's'}.`,
      );
      await load();
    } catch (e: any) {
      setError(e?.message || 'Failed to detect runtimes');
    } finally {
      setDetecting(false);
    }
  };

  const toggleTrust = () =>
    act(
      () => (trusted ? invoke('revoke_workspace_trust') : invoke('trust_workspace')),
      'Failed to change workspace trust',
    );

  if (!matches('Code Execution', 'Runtime settings for code blocks')) return null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ds-space-5)' }}>
      <header>
        <h3
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--ds-space-2)',
            font: 'inherit',
            fontSize: 'var(--ds-text-lg)',
            fontWeight: 600,
            color: 'var(--ds-fg)',
          }}
        >
          <Terminal size={18} aria-hidden="true" />
          Code Execution
        </h3>
        <p style={{ marginTop: 'var(--ds-space-2)', fontSize: 'var(--ds-text-sm)', color: 'var(--ds-fg-muted)' }}>
          Run code blocks in place. A block is runnable once its language has a configured
          runtime and the workspace is trusted.
        </p>
      </header>

      {error && <Banner tone="var(--ds-danger)">{error}</Banner>}
      {notice && <Banner tone="var(--ds-success)">{notice}</Banner>}

      {/* Trust ---------------------------------------------------------- */}
      <DsSurface
        variant="sunken"
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: 'var(--ds-space-4)',
          padding: 'var(--ds-space-4)',
        }}
      >
        <div style={{ display: 'flex', gap: 'var(--ds-space-3)' }}>
          <span style={{ color: trusted ? 'var(--ds-success)' : 'var(--ds-warning)', flex: 'none' }}>
            {trusted ? <ShieldCheck size={18} aria-hidden="true" /> : <ShieldAlert size={18} aria-hidden="true" />}
          </span>
          <div>
            <div style={{ fontSize: 'var(--ds-text-base)', fontWeight: 500, color: 'var(--ds-fg)' }}>
              {trusted ? 'This workspace is trusted' : 'This workspace is not trusted'}
            </div>
            <p style={{ marginTop: 'var(--ds-space-1)', fontSize: 'var(--ds-text-sm)', color: 'var(--ds-fg-muted)' }}>
              {/* Anyone with write access to a shared document can add a code
                  block, and running one executes it on this machine as you. */}
              Code blocks run as you, with your files and network. Trust a workspace only if you
              trust everyone who can write to its documents.
            </p>
          </div>
        </div>
        <DsButton variant={trusted ? 'default' : 'primary'} size="sm" onClick={toggleTrust}>
          {trusted ? 'Revoke trust' : 'Trust workspace'}
        </DsButton>
      </DsSurface>

      {/* Configured runtimes -------------------------------------------- */}
      <section style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ds-space-3)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--ds-space-3)' }}>
          <h4 style={{ fontSize: 'var(--ds-text-base)', fontWeight: 600, color: 'var(--ds-fg)' }}>Runtimes</h4>
          <DsButton size="sm" onClick={detect} disabled={detecting}>
            <Search size={13} aria-hidden="true" style={{ marginRight: 'var(--ds-space-1)' }} />
            {detecting ? 'Detecting…' : 'Detect installed'}
          </DsButton>
        </div>

        {runtimes.map((rt) => (
          <DsSurface
            key={rt.id}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 'var(--ds-space-3)',
              padding: 'var(--ds-space-3) var(--ds-space-4)',
            }}
          >
            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--ds-space-2)' }}>
                <span style={{ fontWeight: 500, color: 'var(--ds-fg)' }}>{rt.language}</span>
                {rt.is_default && (
                  <span
                    style={{
                      fontSize: 'var(--ds-text-xs)',
                      padding: '1px var(--ds-space-2)',
                      borderRadius: 'var(--ds-radius-pill)',
                      background: 'color-mix(in srgb, var(--ds-accent) 14%, transparent)',
                      color: 'var(--ds-accent)',
                    }}
                  >
                    Default
                  </span>
                )}
              </div>
              <div
                style={{
                  fontSize: 'var(--ds-text-xs)',
                  color: 'var(--ds-fg-meta)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {rt.executable_path}
                {rt.version && ` · ${rt.version}`}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 'var(--ds-space-2)', flex: 'none' }}>
              {!rt.is_default && (
                <DsButton size="sm" onClick={() => setDefault(rt.language, rt.executable_path)}>
                  Set default
                </DsButton>
              )}
              <DsButton size="sm" variant="danger" onClick={() => removeRuntime(rt.id)}>
                Remove
              </DsButton>
            </div>
          </DsSurface>
        ))}

        {runtimes.length === 0 && !loading && (
          <p style={{ fontSize: 'var(--ds-text-sm)', color: 'var(--ds-fg-muted)' }}>
            No runtimes configured. <strong>Detect installed</strong> finds the ones already on this
            machine, or add one below.
          </p>
        )}
      </section>

      {/* Add ------------------------------------------------------------ */}
      <section
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--ds-space-3)',
          paddingTop: 'var(--ds-space-4)',
          borderTop: '1px solid var(--ds-border)',
        }}
      >
        <h4 style={{ fontSize: 'var(--ds-text-base)', fontWeight: 600, color: 'var(--ds-fg)' }}>Add a runtime</h4>
        <div style={{ display: 'flex', gap: 'var(--ds-space-3)', flexWrap: 'wrap' }}>
          <DsInput
            list="frontmatter-known-languages"
            placeholder="Language (e.g. python, go)"
            value={newLanguage}
            aria-label="Language"
            onChange={(e) => setNewLanguage(e.target.value)}
            style={{ flex: '1 1 12rem' }}
          />
          {/* The catalog comes from Rust, so this offers exactly the languages
              that can actually be run. */}
          <datalist id="frontmatter-known-languages">
            {languages.map((lang) => (
              <option key={lang.id} value={lang.id} />
            ))}
          </datalist>
          <DsInput
            placeholder="Executable path (e.g. /usr/bin/python3)"
            value={newPath}
            aria-label="Executable path"
            onChange={(e) => setNewPath(e.target.value)}
            style={{ flex: '2 1 18rem' }}
          />
          <DsButton variant="primary" onClick={addRuntime} disabled={!newLanguage.trim() || !newPath.trim()}>
            Add
          </DsButton>
        </div>
      </section>
    </div>
  );
}

function Banner({ tone, children }: { tone: string; children: React.ReactNode }) {
  return (
    <div
      role="status"
      style={{
        fontSize: 'var(--ds-text-sm)',
        color: tone,
        background: `color-mix(in srgb, ${tone} 10%, transparent)`,
        border: `1px solid color-mix(in srgb, ${tone} 35%, transparent)`,
        borderRadius: 'var(--ds-radius-md)',
        padding: 'var(--ds-space-2) var(--ds-space-3)',
      }}
    >
      {children}
    </div>
  );
}
