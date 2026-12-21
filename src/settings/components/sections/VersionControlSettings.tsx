import React, { useEffect, useState } from 'react';
import { GitBranch } from 'lucide-react';
import { useSettingsStore, DEFAULT_VERSION_CONTROL, type VersionControlSettings } from '../../settingsStore';
import { ConnectForgePanel } from '../../../forge/ConnectForgePanel';
import { DsSelect } from '../../../design/components';
import { COMMIT_POLICY_LABELS, type CommitPolicy } from '../../../forge/commitPolicy';
import { invoke } from '../../../filesystem/tauriCommands';
import { useGitStore } from '../../../git/gitStore';

interface Props {
  matches: (label: string, desc: string, key?: string) => boolean;
}

export function VersionControlSettings({ matches }: Props) {
  const { settings, updateSettings } = useSettingsStore();
  const vc = settings.versionControl;
  const workspacePath = useGitStore((s) => s.workspacePath);
  const [gitAuthor, setGitAuthor] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    let active = true;
    void invoke<string | null>('git_user_name', { path: workspacePath })
      .then((name) => { if (active) setGitAuthor(name); })
      .catch(() => { if (active) setGitAuthor(null); });
    return () => { active = false; };
  }, [workspacePath]);

  const updateVC = (partial: Partial<VersionControlSettings>) => {
    updateSettings({ versionControl: { ...vc, ...partial } });
  };

  const isModified = (key: keyof VersionControlSettings) =>
    JSON.stringify(vc[key]) !== JSON.stringify(DEFAULT_VERSION_CONTROL[key]);

  const resetVC = (key: keyof VersionControlSettings) => {
    updateVC({ [key]: DEFAULT_VERSION_CONTROL[key] });
  };

  const Toggle = ({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) => (
    <button
      type="button"
      onClick={() => onChange(!value)}
      className="cursor-pointer py-1.5 px-3 rounded-lg font-medium text-xs flex items-center gap-2 select-none border transition-colors"
      style={{
        backgroundColor: value ? 'var(--ds-tint)' : 'var(--ds-surface)',
        borderColor: value ? 'var(--ds-accent)' : 'var(--ds-border)',
        color: 'var(--ds-fg)',
      }}
    >
      <span
        className="w-2 h-2 rounded-full"
        style={{ backgroundColor: value ? 'var(--ds-success)' : 'var(--ds-fg-meta)' }}
      />
      {value ? 'Enabled' : 'Disabled'}
    </button>
  );

  return (
    <div style={{ color: 'var(--ds-fg)' }}>
      <h3 className="text-base font-medium mb-4 flex items-center gap-2">
        <GitBranch className="w-4 h-4" style={{ color: 'var(--ds-accent)' }} />
        Version Control
      </h3>

      {matches('Git provider', 'Connect GitHub to open repositories and commit', 'forge.connection') && (
        <div
          className="p-4 mb-4 rounded-xl border"
          style={{
            backgroundColor: 'var(--ds-surface)',
            borderColor: 'var(--ds-border)',
          }}
        >
          <ConnectForgePanel kind="github" />
        </div>
      )}

      {matches('Git author', 'Local git user.name used for commits', 'versionControl.author') && gitAuthor !== undefined && (
        <div
          className="flex flex-col md:flex-row md:items-center justify-between py-4 border-b"
          style={{ borderColor: 'var(--ds-border-soft)' }}
        >
          <div className="flex-1 pr-6">
            <span className="font-medium text-sm select-none">Git author</span>
            {!gitAuthor && (
              <p className="text-xs mt-1 leading-relaxed select-none" style={{ color: 'var(--ds-warning)' }}>
                Not configured. Set <code>user.name</code> and <code>user.email</code> in git config.
              </p>
            )}
          </div>
          <div className="mt-2 md:mt-0 flex-shrink-0 flex items-center min-w-[180px] justify-end">
            <span className="text-xs font-mono" style={{ color: gitAuthor ? 'var(--ds-fg-muted)' : 'var(--ds-warning)' }}>
              {gitAuthor || 'Unset'}
            </span>
          </div>
        </div>
      )}

      {matches('Automatic commits', 'When an open document is committed to its repository', 'versionControl.commitPolicy') && (
        <div
          className="group flex flex-col md:flex-row md:items-center justify-between py-4 border-b"
          style={{ borderColor: 'var(--ds-border-soft)' }}
        >
          <div className="flex-1 pr-6 flex items-center gap-2">
            <span className="font-medium text-sm select-none">Automatic commits</span>
            {isModified('commitPolicy') && (
              <button
                type="button"
                onClick={() => resetVC('commitPolicy')}
                className="text-[11px] hover:underline cursor-pointer"
                style={{ color: 'var(--ds-accent)' }}
              >
                Reset
              </button>
            )}
          </div>
          <div className="mt-3 md:mt-0 flex-shrink-0 flex items-center min-w-[180px] justify-end">
            <DsSelect
              value={vc.commitPolicy}
              aria-label="Automatic commits"
              onChange={(e) => updateVC({ commitPolicy: e.target.value as CommitPolicy })}
            >
              {(Object.keys(COMMIT_POLICY_LABELS) as CommitPolicy[]).map((policy) => (
                <option key={policy} value={policy}>
                  {COMMIT_POLICY_LABELS[policy]}
                </option>
              ))}
            </DsSelect>
          </div>
        </div>
      )}

      {matches('Enable Version Control', 'Turn version control on or off for the current workspace', 'versionControl.enabled') && (
        <div className="group flex flex-col md:flex-row md:items-center justify-between py-4">
          <div className="flex-1 pr-6">
            <div className="flex items-center gap-2">
              <span className="font-medium text-sm select-none">Enable Version Control</span>
              {isModified('enabled') && (
                <button
                  type="button"
                  onClick={() => resetVC('enabled')}
                  className="text-[11px] hover:underline cursor-pointer"
                  style={{ color: 'var(--ds-accent)' }}
                >
                  Reset
                </button>
              )}
            </div>
            <p className="text-xs mt-1 select-none" style={{ color: 'var(--ds-fg-meta)' }}>
              When off, History falls back to local snapshots.
            </p>
          </div>
          <div className="mt-3 md:mt-0 flex-shrink-0 flex items-center min-w-[180px] justify-end">
            <Toggle value={vc.enabled} onChange={(v) => updateVC({ enabled: v })} />
          </div>
        </div>
      )}

    </div>
  );
}