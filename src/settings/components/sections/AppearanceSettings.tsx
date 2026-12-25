import React from 'react';
import { useTranslation } from 'react-i18next';
import { RotateCcw } from 'lucide-react';
import { DsButton, DsInput, DsSelect } from '../../../design/components';
import { useSettingsStore, DEFAULT_SETTINGS, Settings, GitHubThemeId } from '../../settingsStore';
import { SUPPORTED_LANGUAGES, type LanguageCode } from '../../../i18n';
import { SettingRow } from '../SettingRow';

interface Props {
  matches: (label: string, desc: string, key?: string) => boolean;
}

const COLOR_FIELDS = [
  { key: 'textColor' as const, desc: 'color text foreground', hasPicker: true },
  { key: 'backgroundColor' as const, desc: 'color background canvas', hasPicker: true },
  { key: 'secondaryBgColor' as const, desc: 'color secondary sidebar', hasPicker: true },
  { key: 'noteBgColor' as const, desc: 'color note card', hasPicker: true },
  { key: 'caretColor' as const, desc: 'color cursor caret', hasPicker: true },
  { key: 'selectionBgColor' as const, desc: 'color selection highlight', hasPicker: false },
  { key: 'linkColor' as const, desc: 'color link accent', hasPicker: true },
] as const;

export function AppearanceSettings({ matches }: Props) {
  const { t } = useTranslation();
  const { settings, updateSettings } = useSettingsStore();
  const isModified = (key: keyof Settings) =>
    JSON.stringify(settings[key]) !== JSON.stringify(DEFAULT_SETTINGS[key]);
  const resetSetting = (key: keyof Settings) =>
    updateSettings({ [key]: DEFAULT_SETTINGS[key] });

  const isColorModified = (colorKey: keyof Settings['customColors']) =>
    settings.customColors[colorKey] !== DEFAULT_SETTINGS.customColors[colorKey];

  const anyColorModified = COLOR_FIELDS.some(({ key }) => isColorModified(key));

  const updateColor = (colorKey: keyof Settings['customColors'], value: string) => {
    updateSettings({
      themeType: 'custom',
      customColors: { ...settings.customColors, [colorKey]: value },
    });
  };

  const resetColor = (colorKey: keyof Settings['customColors']) => {
    updateColor(colorKey, DEFAULT_SETTINGS.customColors[colorKey]);
  };

  const visibleColors = COLOR_FIELDS.filter(({ key, desc }) =>
    matches(t(`settings.appearance.colors.${key}`), desc, key),
  );

  const languageLabel = t('settings.appearance.language');
  const languageDesc = t('settings.appearance.languageDesc');
  const colorThemeLabel = t('settings.appearance.colorTheme');
  const colorThemeDesc = t('settings.appearance.colorThemeDesc');
  const iconStyleLabel = t('settings.appearance.iconStyle');
  const iconStyleDesc = t('settings.appearance.iconStyleDesc');

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col">
        {matches(languageLabel, languageDesc, 'language') && (
          <SettingRow
            settingKey="language"
            label={languageLabel}
            description={languageDesc}
            modified={isModified('language')}
            onReset={() => resetSetting('language')}
          >
            <DsSelect
              aria-label={languageLabel}
              value={settings.language}
              onChange={(e) => updateSettings({ language: e.target.value as LanguageCode })}
            >
              {SUPPORTED_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.nativeName} ({lang.name})
                </option>
              ))}
            </DsSelect>
          </SettingRow>
        )}

        {matches(colorThemeLabel, colorThemeDesc, 'themeType') && (
          <SettingRow
            settingKey="themeType"
            label={colorThemeLabel}
            description={colorThemeDesc}
            modified={isModified('themeType')}
            onReset={() => resetSetting('themeType')}
          >
            <DsSelect
              aria-label={colorThemeLabel}
              value={settings.themeType}
              onChange={(e) => updateSettings({ themeType: e.target.value as GitHubThemeId })}
            >
              <option value="github_light_default">{t('settings.appearance.themes.github_light_default')}</option>
              <option value="github_light_high_contrast">{t('settings.appearance.themes.github_light_high_contrast')}</option>
              <option value="github_light_colorblind">{t('settings.appearance.themes.github_light_colorblind')}</option>
              <option value="github_light_legacy">{t('settings.appearance.themes.github_light_legacy')}</option>
              <option value="github_dark_default">{t('settings.appearance.themes.github_dark_default')}</option>
              <option value="github_dark_high_contrast">{t('settings.appearance.themes.github_dark_high_contrast')}</option>
              <option value="github_dark_colorblind">{t('settings.appearance.themes.github_dark_colorblind')}</option>
              <option value="github_dark_dimmed">{t('settings.appearance.themes.github_dark_dimmed')}</option>
              <option value="github_dark_legacy">{t('settings.appearance.themes.github_dark_legacy')}</option>
              <option value="custom">{t('settings.appearance.themes.custom')}</option>
            </DsSelect>
          </SettingRow>
        )}

        {matches(iconStyleLabel, iconStyleDesc, 'iconStyle') && (
          <SettingRow
            settingKey="iconStyle"
            label={iconStyleLabel}
            description={iconStyleDesc}
            modified={isModified('iconStyle')}
            onReset={() => resetSetting('iconStyle')}
          >
            <div
              className="flex gap-0.5 rounded-lg p-0.5"
              style={{
                backgroundColor: 'var(--ds-surface-sunken)',
                boxShadow: 'var(--ds-ring)',
              }}
            >
              {(['clean', 'minimal', 'bold'] as const).map((style) => {
                const active = settings.iconStyle === style;
                return (
                  <button
                    key={style}
                    type="button"
                    onClick={() => updateSettings({ iconStyle: style })}
                    aria-pressed={active}
                    className="py-1 px-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer"
                    style={{
                      backgroundColor: active ? 'var(--ds-surface)' : 'transparent',
                      color: active ? 'var(--ds-fg)' : 'var(--ds-fg-muted)',
                      boxShadow: active ? 'var(--ds-ring)' : 'none',
                    }}
                  >
                    {t(`settings.appearance.iconStyles.${style}`)}
                  </button>
                );
              })}
            </div>
          </SettingRow>
        )}
      </div>

      {visibleColors.length > 0 && (
        <section className="flex flex-col gap-1">
          <div className="flex items-center justify-between pt-2 pb-1">
            <h3
              className="text-[11px] font-medium uppercase tracking-wider m-0"
              style={{ color: 'var(--ds-fg-meta)' }}
            >
              {t('settings.appearance.customColors')}
            </h3>
            {anyColorModified && (
              <DsButton
                variant="ghost"
                size="sm"
                onClick={() =>
                  updateSettings({
                    themeType: 'custom',
                    customColors: { ...DEFAULT_SETTINGS.customColors },
                  })
                }
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                {t('settings.appearance.resetColors')}
              </DsButton>
            )}
          </div>

          <div className="flex flex-col">
            {visibleColors.map(({ key, desc, hasPicker }) => {
              const label = t(`settings.appearance.colors.${key}`);
              return (
                <SettingRow
                  key={key}
                  settingKey={`customColors.${key}`}
                  label={label}
                  description={desc}
                  modified={isColorModified(key)}
                  onReset={() => resetColor(key)}
                >
                  <div className="flex items-center gap-2">
                    {hasPicker && (
                      <input
                        type="color"
                        aria-label={label}
                        value={settings.customColors[key]}
                        onChange={(e) => updateColor(key, e.target.value)}
                        className="w-7 h-7 rounded border outline-none cursor-pointer"
                        style={{ borderColor: 'var(--ds-border)' }}
                      />
                    )}
                    <DsInput
                      type="text"
                      aria-label={t('settings.appearance.colorHexAria', { label })}
                      value={settings.customColors[key]}
                      onChange={(e) => updateColor(key, e.target.value)}
                      className="font-mono text-center"
                      style={{ width: '92px', padding: '5px 8px', fontSize: 'var(--ds-text-xs)' }}
                    />
                  </div>
                </SettingRow>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
