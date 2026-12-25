import { useTranslation } from 'react-i18next';
import { Check, Code } from 'lucide-react';
import { DEFAULT_SETTINGS, Settings } from '../settingsStore';
import { showConfirmDialog } from '../../lib/tauriDialog';

interface JsonSettingsEditorProps {
  jsonText: string;
  jsonError: string | null;
  onJsonChange: (value: string) => void;
  onResetAll: (settings: Settings) => void;
}

export function JsonSettingsEditor({
  jsonText,
  jsonError,
  onJsonChange,
  onResetAll,
}: JsonSettingsEditorProps) {
  const { t } = useTranslation();
  return (
    <div className="h-full flex flex-col gap-4">
      <div className="flex items-center justify-between border-b theme-border pb-3">
        <div>
          <h3 className="text-base font-bold flex items-center gap-2">
            <Code className="w-5 h-5 text-[var(--editor-link-color)]" />
            settings.json
          </h3>
          <p className="text-xs opacity-50 mt-1 select-none">
            {t('settings.json.description')}
          </p>
        </div>
        <button
          onClick={async () => {
            const confirmed = await showConfirmDialog(t('settings.json.resetConfirmTitle'), t('settings.json.resetConfirmMessage'));
            if (confirmed) onResetAll(DEFAULT_SETTINGS);
          }}
          className="py-1 px-3 theme-bg-danger-soft theme-hover-bg-danger-soft border theme-border-danger-soft theme-text-danger theme-hover-text-danger rounded-xl font-bold text-xs select-none cursor-pointer"
        >
          {t('settings.json.resetAllDefaults')}
        </button>
      </div>

      <div className="flex-1 flex flex-col relative min-h-[300px]">
        <textarea
          value={jsonText}
          onChange={(event) => onJsonChange(event.target.value)}
          className="w-full h-full flex-1 p-5 font-mono text-xs bg-[var(--editor-secondary-bg)] rounded-xl border border-[var(--editor-fenced-code-border)] outline-none text-[var(--editor-text-color)] resize-none"
          style={{
            fontFamily: 'var(--font-mono), monospace',
            lineHeight: '1.6',
          }}
          placeholder={t('settings.json.placeholder')}
          spellCheck={false}
        />

        {jsonError && (
          <div className="mt-3 p-4 rounded-xl theme-bg-danger-soft border theme-border-danger-soft theme-text-danger font-mono text-[11px] leading-relaxed select-none">
            <strong>{t('settings.json.syntaxError')}</strong> {jsonError}
          </div>
        )}
        {!jsonError && (
          <div className="mt-3 p-3.5 rounded-xl bg-[var(--editor-secondary-bg)] border border-[var(--editor-fenced-code-border)] text-[var(--ds-success,var(--editor-link-color))] font-semibold text-[11px] select-none flex items-center gap-1.5">
            <Check className="w-3.5 h-3.5" /> {t('settings.json.parsedSuccess')}
          </div>
        )}
      </div>
    </div>
  );
}
