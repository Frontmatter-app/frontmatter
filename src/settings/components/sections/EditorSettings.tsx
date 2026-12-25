import React from 'react';
import { useTranslation } from 'react-i18next';
import { DsInput, DsSelect, DsToggle } from '../../../design/components';
import { useSettingsStore, DEFAULT_SETTINGS, Settings } from '../../settingsStore';
import { SettingRow } from '../SettingRow';
import { FontPicker } from '../FontPicker';

interface Props {
  matches: (label: string, desc: string, key?: string) => boolean;
}

export function EditorSettings({ matches }: Props) {
  const { t } = useTranslation();
  const { settings, updateSettings } = useSettingsStore();
  const isModified = (key: keyof Settings) =>
    JSON.stringify(settings[key]) !== JSON.stringify(DEFAULT_SETTINGS[key]);
  const resetSetting = (key: keyof Settings) =>
    updateSettings({ [key]: DEFAULT_SETTINGS[key] });

  return (
    <div className="flex flex-col">
      {matches(t('settings.editor.autoSave'), t('settings.editor.autoSaveDesc'), 'autoSave') && (
        <SettingRow
          settingKey="autoSave"
          label={t('settings.editor.autoSave')}
          description={t('settings.editor.autoSaveDesc')}
          modified={isModified('autoSave')}
          onReset={() => resetSetting('autoSave')}
        >
          <DsToggle
            checked={settings.autoSave}
            onChange={(autoSave) => updateSettings({ autoSave })}
            label={t('settings.editor.autoSave')}
          />
        </SettingRow>
      )}

      {matches(t('settings.editor.editorWidth'), t('settings.editor.editorWidthDesc'), 'editorWidth') && (
        <SettingRow
          settingKey="editorWidth"
          label={t('settings.editor.editorWidth')}
          description={t('settings.editor.editorWidthDesc')}
          modified={isModified('editorWidth')}
          onReset={() => resetSetting('editorWidth')}
        >
          <div
            className="flex gap-0.5 rounded-lg p-0.5"
            style={{
              backgroundColor: 'var(--ds-surface-sunken)',
              boxShadow: 'var(--ds-ring)',
            }}
          >
            {(['narrow', 'medium', 'wide', 'full'] as const).map((opt) => {
              const active = settings.editorWidth === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() => updateSettings({ editorWidth: opt })}
                  aria-pressed={active}
                  className="py-1 px-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--ds-surface)' : 'transparent',
                    color: active ? 'var(--ds-fg)' : 'var(--ds-fg-muted)',
                    boxShadow: active ? 'var(--ds-ring)' : 'none',
                  }}
                >
                  {t(`settings.editor.widths.${opt}`)}
                </button>
              );
            })}
          </div>
        </SettingRow>
      )}

      {matches(t('settings.editor.fontFamily'), t('settings.editor.fontFamilyDesc'), 'fontFamily') && (
        <SettingRow
          settingKey="fontFamily"
          label={t('settings.editor.fontFamily')}
          description={t('settings.editor.fontFamilyDesc')}
          modified={isModified('fontFamily')}
          onReset={() => resetSetting('fontFamily')}
        >
          <FontPicker
            value={settings.fontFamily}
            onChange={(fontFamily) => updateSettings({ fontFamily })}
          />
        </SettingRow>
      )}

      {matches(t('settings.editor.fontSize'), t('settings.editor.fontSizeDesc'), 'fontSize') && (
        <SettingRow
          settingKey="fontSize"
          label={t('settings.editor.fontSize')}
          description={t('settings.editor.fontSizeDesc')}
          modified={isModified('fontSize')}
          onReset={() => resetSetting('fontSize')}
        >
          <DsInput
            type="text"
            aria-label={t('settings.editor.fontSize')}
            value={settings.fontSize}
            onChange={(e) => updateSettings({ fontSize: e.target.value })}
            className="text-center"
            style={{ width: '80px', padding: '6px 8px', fontSize: 'var(--ds-text-sm)' }}
          />
        </SettingRow>
      )}

      {matches(t('settings.editor.lineHeight'), t('settings.editor.lineHeightDesc'), 'lineHeight') && (
        <SettingRow
          settingKey="lineHeight"
          label={t('settings.editor.lineHeight')}
          description={t('settings.editor.lineHeightDesc')}
          modified={isModified('lineHeight')}
          onReset={() => resetSetting('lineHeight')}
        >
          <DsInput
            type="text"
            aria-label={t('settings.editor.lineHeight')}
            value={settings.lineHeight}
            onChange={(e) => updateSettings({ lineHeight: e.target.value })}
            className="text-center"
            style={{ width: '80px', padding: '6px 8px', fontSize: 'var(--ds-text-sm)' }}
          />
        </SettingRow>
      )}

      {matches(t('settings.editor.typewriterMode'), t('settings.editor.typewriterModeDesc'), 'typewriterMode') && (
        <SettingRow
          settingKey="typewriterMode"
          label={t('settings.editor.typewriterMode')}
          description={t('settings.editor.typewriterModeDesc')}
          modified={isModified('typewriterMode')}
          onReset={() => resetSetting('typewriterMode')}
        >
          <DsToggle
            checked={settings.typewriterMode}
            onChange={(typewriterMode) => updateSettings({ typewriterMode })}
            label={t('settings.editor.typewriterMode')}
          />
        </SettingRow>
      )}

      {matches(t('settings.editor.spellCheck'), t('settings.editor.spellCheckDesc'), 'spellCheck') && (
        <SettingRow
          settingKey="spellCheck"
          label={t('settings.editor.spellCheck')}
          description={t('settings.editor.spellCheckDesc')}
          modified={isModified('spellCheck')}
          onReset={() => resetSetting('spellCheck')}
        >
          <DsToggle
            checked={settings.spellCheck}
            onChange={(spellCheck) => updateSettings({ spellCheck })}
            label={t('settings.editor.spellCheck')}
          />
        </SettingRow>
      )}

      {matches(t('settings.editor.grammarCheck'), t('settings.editor.grammarCheckDesc'), 'grammarCheck') && (
        <SettingRow
          settingKey="grammarCheck"
          label={t('settings.editor.grammarCheck')}
          description={t('settings.editor.grammarCheckDesc')}
          modified={isModified('grammarCheck')}
          onReset={() => resetSetting('grammarCheck')}
        >
          <DsToggle
            checked={settings.grammarCheck}
            onChange={(grammarCheck) => updateSettings({ grammarCheck })}
            label={t('settings.editor.grammarCheck')}
          />
        </SettingRow>
      )}

      {matches(t('settings.editor.grammarDialect'), t('settings.editor.grammarDialectDesc'), 'grammarDialect') && (
        <SettingRow
          settingKey="grammarDialect"
          label={t('settings.editor.grammarDialect')}
          description={t('settings.editor.grammarDialectDesc')}
          modified={isModified('grammarDialect')}
          onReset={() => resetSetting('grammarDialect')}
        >
          <DsSelect
            aria-label={t('settings.editor.grammarDialect')}
            value={settings.grammarDialect}
            onChange={(e) =>
              updateSettings({
                grammarDialect: e.target.value as Settings['grammarDialect'],
              })
            }
          >
            <option value="american">{t('settings.editor.dialects.american')}</option>
            <option value="british">{t('settings.editor.dialects.british')}</option>
            <option value="canadian">{t('settings.editor.dialects.canadian')}</option>
            <option value="australian">{t('settings.editor.dialects.australian')}</option>
            <option value="indian">{t('settings.editor.dialects.indian')}</option>
          </DsSelect>
        </SettingRow>
      )}

      {matches(t('settings.editor.autoCorrect'), t('settings.editor.autoCorrectDesc'), 'autoCorrect') && (
        <SettingRow
          settingKey="autoCorrect"
          label={t('settings.editor.autoCorrect')}
          description={t('settings.editor.autoCorrectDesc')}
          modified={isModified('autoCorrect')}
          onReset={() => resetSetting('autoCorrect')}
        >
          <DsToggle
            checked={settings.autoCorrect}
            onChange={(autoCorrect) => updateSettings({ autoCorrect })}
            label={t('settings.editor.autoCorrect')}
          />
        </SettingRow>
      )}

      {matches(t('settings.editor.smartPunctuation'), t('settings.editor.smartPunctuationDesc'), 'smartPunctuation') && (
        <SettingRow
          settingKey="smartPunctuation"
          label={t('settings.editor.smartPunctuation')}
          description={t('settings.editor.smartPunctuationDesc')}
          modified={isModified('smartPunctuation')}
          onReset={() => resetSetting('smartPunctuation')}
        >
          <DsToggle
            checked={settings.smartPunctuation}
            onChange={(smartPunctuation) => updateSettings({ smartPunctuation })}
            label={t('settings.editor.smartPunctuation')}
          />
        </SettingRow>
      )}

      {matches(t('settings.editor.trackChanges'), t('settings.editor.trackChangesDesc'), 'trackChanges') && (
        <SettingRow
          settingKey="trackChanges"
          label={t('settings.editor.trackChanges')}
          description={t('settings.editor.trackChangesDesc')}
          modified={isModified('trackChanges')}
          onReset={() => resetSetting('trackChanges')}
        >
          <DsToggle
            checked={settings.trackChanges}
            onChange={(trackChanges) => updateSettings({ trackChanges })}
            label={t('settings.editor.trackChanges')}
          />
        </SettingRow>
      )}

      {matches(t('settings.editor.pasteProvenance'), t('settings.editor.pasteProvenanceDesc'), 'showProvenance') && (
        <SettingRow
          settingKey="showProvenance"
          label={t('settings.editor.pasteProvenance')}
          description={t('settings.editor.pasteProvenanceDesc')}
          modified={isModified('showProvenance')}
          onReset={() => resetSetting('showProvenance')}
        >
          <DsToggle
            checked={settings.showProvenance}
            onChange={(showProvenance) => updateSettings({ showProvenance })}
            label={t('settings.editor.pasteProvenance')}
          />
        </SettingRow>
      )}
    </div>
  );
}
