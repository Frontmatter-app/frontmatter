import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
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
  const { t } = useTranslation();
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
      {value ? t('common.enabled') : t('common.disabled')}
    </button>
  );

  return (
    <div style={{ color: 'var(--ds-fg)' }}>
      <h3 className="text-base font-medium mb-4 flex items-center gap-2">
        <GitBranch className="w-4 h-4" style={{ color: 'var(--ds-accent)' }} />
        {t('settings.versionControl.title')}
      </h3>

      {matches(t('settings.versionControl.gitProvider'), t('settings.versionControl.gitProviderDesc'), 'forge.connection') && (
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

      {matches(t('settings.versionControl.gitAuthor'), t('settings.versionControl.gitAuthorDesc'), 'versionControl.author') && gitAuthor !== undefined && (
        <div
          className="flex flex-col md:flex-row md:items-center justify-between py-4 border-b"
          style={{ borderColor: 'var(--ds-border-soft)' }}
        >
          <div className="flex-1 pr-6">
            <span className="font-medium text-sm select-none">{t('settings.versionControl.gitAuthor')}</span>
            {!gitAuthor && (
              <p className="text-xs mt-1 leading-relaxed select-none" style={{ color: 'var(--ds-warning)' }}>
                {t('settings.versionControl.gitAuthorWarningPrefix')} <code>user.name</code> {t('settings.versionControl.gitAuthorWarningAnd')} <code>user.email</code> {t('settings.versionControl.gitAuthorWarningSuffix')}
              </p>
            )}
          </div>
          <div className="mt-2 md:mt-0 flex-shrink-0 flex items-center min-w-[180px] justify-end">
            <span className="text-xs font-mono" style={{ color: gitAuthor ? 'var(--ds-fg-muted)' : 'var(--ds-warning)' }}>
              {gitAuthor || t('settings.versionControl.gitAuthorUnset')}
            </span>
          </div>
        </div>
      )}

      {matches(t('settings.versionControl.automaticCommits'), t('settings.versionControl.automaticCommitsDesc'), 'versionControl.commitPolicy') && (
        <div
          className="group flex flex-col md:flex-row md:items-center justify-between py-4 border-b"
          style={{ borderColor: 'var(--ds-border-soft)' }}
        >
          <div className="flex-1 pr-6 flex items-center gap-2">
            <span className="font-medium text-sm select-none">{t('settings.versionControl.automaticCommits')}</span>
            {isModified('commitPolicy') && (
              <button
                type="button"
                onClick={() => resetVC('commitPolicy')}
                className="text-[11px] hover:underline cursor-pointer"
                style={{ color: 'var(--ds-accent)' }}
              >
                {t('common.reset')}
              </button>
            )}
          </div>
          <div className="mt-3 md:mt-0 flex-shrink-0 flex items-center min-w-[180px] justify-end">
            <DsSelect
              value={vc.commitPolicy}
              aria-label={t('settings.versionControl.automaticCommits')}
              onChange={(e) => updateVC({ commitPolicy: e.target.value as CommitPolicy })}
            >
              {(Object.keys(COMMIT_POLICY_LABELS) as CommitPolicy[]).map((policy) => (
                <option key={policy} value={policy}>
                  {t(`settings.versionControl.commitPolicies.${policy}`)}
                </option>
              ))}
            </DsSelect>
          </div>
        </div>
      )}

      {matches(t('settings.versionControl.enableVersionControl'), t('settings.versionControl.enableVersionControlDesc'), 'versionControl.enabled') && (
        <div className="group flex flex-col md:flex-row md:items-center justify-between py-4">
          <div className="flex-1 pr-6">
            <div className="flex items-center gap-2">
              <span className="font-medium text-sm select-none">{t('settings.versionControl.enableVersionControl')}</span>
              {isModified('enabled') && (
                <button
                  type="button"
                  onClick={() => resetVC('enabled')}
                  className="text-[11px] hover:underline cursor-pointer"
                  style={{ color: 'var(--ds-accent)' }}
                >
                  {t('common.reset')}
                </button>
              )}
            </div>
            <p className="text-xs mt-1 select-none" style={{ color: 'var(--ds-fg-meta)' }}>
              {t('settings.versionControl.enableVersionControlHint')}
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