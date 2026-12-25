import { useTranslation } from 'react-i18next';
import { Code, Layout, Search, X } from 'lucide-react';
import { DsButton } from '../../design/components';

interface SettingsModalHeaderProps {
  mode: 'ui' | 'json';
  searchQuery: string;
  onModeChange: (mode: 'ui' | 'json') => void;
  onSearchChange: (query: string) => void;
  onClose: () => void;
}

export function SettingsModalHeader({
  mode,
  searchQuery,
  onModeChange,
  onSearchChange,
  onClose,
}: SettingsModalHeaderProps) {
  const { t } = useTranslation();
  return (
    <div
      className="flex items-center justify-between gap-4 px-6 py-3 border-b flex-shrink-0"
      style={{
        backgroundColor: 'var(--ds-surface)',
        borderColor: 'var(--ds-border-soft)',
      }}
    >
      <div className="flex items-center gap-4 flex-1 max-w-md min-w-0">
        <h2
          className="font-medium text-base select-none whitespace-nowrap"
          style={{ color: 'var(--ds-fg)' }}
        >
          {t('settings.title')}
        </h2>

        <div className="relative flex-1 min-w-0">
          <Search
            className="w-3.5 h-3.5 absolute pointer-events-none"
            style={{
              color: 'var(--ds-fg-meta)',
              left: '10px',
              top: '50%',
              transform: 'translateY(-50%)',
            }}
            aria-hidden="true"
          />
          <input
            type="text"
            placeholder={t('common.search')}
            aria-label={t('settings.searchAriaLabel')}
            value={searchQuery}
            onChange={(event) => onSearchChange(event.target.value)}
            className="ds-input"
            style={{
              paddingLeft: '30px',
              paddingRight: searchQuery ? '28px' : '12px',
              paddingTop: '6px',
              paddingBottom: '6px',
              fontSize: 'var(--ds-text-sm)',
            }}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label={t('common.clearSearch')}
              className="absolute p-0.5 rounded cursor-pointer opacity-60 hover:opacity-100 transition-opacity bg-transparent"
              style={{
                color: 'var(--ds-fg-secondary)',
                border: 0,
                right: '8px',
                top: '50%',
                transform: 'translateY(-50%)',
              }}
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2.5 flex-shrink-0">
        <div
          className="flex items-center rounded-lg p-0.5"
          style={{
            backgroundColor: 'var(--ds-surface-sunken)',
            boxShadow: 'var(--ds-ring)',
          }}
        >
          <button
            type="button"
            onClick={() => onModeChange('ui')}
            aria-pressed={mode === 'ui'}
            className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer"
            style={{
              backgroundColor: mode === 'ui' ? 'var(--ds-surface)' : 'transparent',
              color: mode === 'ui' ? 'var(--ds-fg)' : 'var(--ds-fg-muted)',
              boxShadow: mode === 'ui' ? 'var(--ds-ring)' : 'none',
            }}
          >
            <Layout className="w-3.5 h-3.5" aria-hidden="true" />
            {t('settings.modeUi')}
          </button>
          <button
            type="button"
            onClick={() => onModeChange('json')}
            aria-pressed={mode === 'json'}
            className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer"
            style={{
              backgroundColor: mode === 'json' ? 'var(--ds-surface)' : 'transparent',
              color: mode === 'json' ? 'var(--ds-fg)' : 'var(--ds-fg-muted)',
              boxShadow: mode === 'json' ? 'var(--ds-ring)' : 'none',
            }}
          >
            <Code className="w-3.5 h-3.5" aria-hidden="true" />
            {t('settings.modeJson')}
          </button>
        </div>

        <DsButton variant="ghost" iconOnly aria-label={t('common.close')} onClick={onClose}>
          <X className="w-4 h-4" aria-hidden="true" />
        </DsButton>
      </div>
    </div>
  );
}
