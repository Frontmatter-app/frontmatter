import React from 'react';
import { RotateCcw } from 'lucide-react';
import { DsButton, DsInput, DsSelect } from '../../../design/components';
import { useSettingsStore, DEFAULT_SETTINGS, Settings, GitHubThemeId } from '../../settingsStore';
import { SettingRow } from '../SettingRow';

interface Props {
  matches: (label: string, desc: string, key?: string) => boolean;
}

const COLOR_FIELDS = [
  { key: 'textColor' as const, label: 'Text', desc: 'color text foreground', hasPicker: true },
  { key: 'backgroundColor' as const, label: 'Canvas Background', desc: 'color background canvas', hasPicker: true },
  { key: 'secondaryBgColor' as const, label: 'Sidebar Background', desc: 'color secondary sidebar', hasPicker: true },
  { key: 'noteBgColor' as const, label: 'Note Background', desc: 'color note card', hasPicker: true },
  { key: 'caretColor' as const, label: 'Caret', desc: 'color cursor caret', hasPicker: true },
  { key: 'selectionBgColor' as const, label: 'Selection', desc: 'color selection highlight', hasPicker: false },
  { key: 'linkColor' as const, label: 'Link', desc: 'color link accent', hasPicker: true },
] as const;

export function AppearanceSettings({ matches }: Props) {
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

  const visibleColors = COLOR_FIELDS.filter(({ key, label, desc }) =>
    matches(label, desc, key),
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col">
        {matches('Color Theme', 'Choose color theme for the editor and application', 'themeType') && (
          <SettingRow
            settingKey="themeType"
            label="Color Theme"
            description="Choose color theme for the editor and application"
            modified={isModified('themeType')}
            onReset={() => resetSetting('themeType')}
          >
            <DsSelect
              aria-label="Color Theme"
              value={settings.themeType}
              onChange={(e) => updateSettings({ themeType: e.target.value as GitHubThemeId })}
            >
              <option value="github_light_default">GitHub Light Default</option>
              <option value="github_light_high_contrast">GitHub Light High Contrast</option>
              <option value="github_light_colorblind">GitHub Light Colorblind</option>
              <option value="github_light_legacy">GitHub Light (legacy)</option>
              <option value="github_dark_default">GitHub Dark Default</option>
              <option value="github_dark_high_contrast">GitHub Dark High Contrast</option>
              <option value="github_dark_colorblind">GitHub Dark Colorblind</option>
              <option value="github_dark_dimmed">GitHub Dark Dimmed</option>
              <option value="github_dark_legacy">GitHub Dark (legacy)</option>
              <option value="custom">Custom</option>
            </DsSelect>
          </SettingRow>
        )}

        {matches('Icon Style', 'Stroke weight of Lucide icons', 'iconStyle') && (
          <SettingRow
            settingKey="iconStyle"
            label="Icon Style"
            description="Stroke weight of Lucide icons"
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
                    className="py-1 px-2.5 rounded-md text-xs font-medium capitalize transition-colors cursor-pointer"
                    style={{
                      backgroundColor: active ? 'var(--ds-surface)' : 'transparent',
                      color: active ? 'var(--ds-fg)' : 'var(--ds-fg-muted)',
                      boxShadow: active ? 'var(--ds-ring)' : 'none',
                    }}
                  >
                    {style}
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
              Custom colors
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
                Reset colors
              </DsButton>
            )}
          </div>

          <div className="flex flex-col">
            {visibleColors.map(({ key, label, desc, hasPicker }) => (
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
                    aria-label={`${label} hex`}
                    value={settings.customColors[key]}
                    onChange={(e) => updateColor(key, e.target.value)}
                    className="font-mono text-center"
                    style={{ width: '92px', padding: '5px 8px', fontSize: 'var(--ds-text-xs)' }}
                  />
                </div>
              </SettingRow>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
