import React from 'react';
import { useTranslation } from 'react-i18next';
import { RotateCcw } from 'lucide-react';
import type { Settings } from '../settingsStore';

interface SettingRowProps {
  key?: React.Key;
  settingKey: keyof Settings | string;
  label: string;
  description: string;
  modified: boolean;
  onReset: () => void;
  children: React.ReactNode;
}

export function SettingRow({
  settingKey: _settingKey,
  label,
  description: _description,
  modified,
  onReset,
  children,
}: SettingRowProps) {
  const { t } = useTranslation();
  return (
    <div
      className="group flex flex-col md:flex-row md:items-center justify-between gap-3 py-3 border-b"
      style={{ borderColor: 'var(--ds-border-soft)' }}
    >
      <div className="flex items-center gap-2 min-w-0">
        <span
          className="text-sm font-medium select-none truncate"
          style={{ color: 'var(--ds-fg)' }}
        >
          {label}
        </span>
        {modified && (
          <span
            className="w-1.5 h-1.5 rounded-full flex-shrink-0"
            style={{ backgroundColor: 'var(--ds-primary)' }}
            aria-label={t('settings.modified')}
          />
        )}
        {modified && (
          <button
            type="button"
            onClick={onReset}
            title={t('settings.resetToDefault')}
            className="opacity-0 group-hover:opacity-100 flex items-center gap-1 text-[11px] hover:underline transition-opacity cursor-pointer flex-shrink-0 bg-transparent"
            style={{ color: 'var(--ds-primary)', border: 0 }}
          >
            <RotateCcw className="w-3 h-3" aria-hidden="true" />
            {t('common.reset')}
          </button>
        )}
      </div>
      <div className="flex-shrink-0 flex items-center justify-end gap-2">
        {children}
      </div>
    </div>
  );
}
