import React from 'react';
import { DsInput, DsSelect, DsToggle } from '../../../design/components';
import { useSettingsStore, DEFAULT_SETTINGS, Settings } from '../../settingsStore';
import { SettingRow } from '../SettingRow';
import { FontPicker } from '../FontPicker';

interface Props {
  matches: (label: string, desc: string, key?: string) => boolean;
}

export function EditorSettings({ matches }: Props) {
  const { settings, updateSettings } = useSettingsStore();
  const isModified = (key: keyof Settings) =>
    JSON.stringify(settings[key]) !== JSON.stringify(DEFAULT_SETTINGS[key]);
  const resetSetting = (key: keyof Settings) =>
    updateSettings({ [key]: DEFAULT_SETTINGS[key] });

  return (
    <div className="flex flex-col">
      {matches('Auto Save', 'Automatically save document edits', 'autoSave') && (
        <SettingRow
          settingKey="autoSave"
          label="Auto Save"
          description="Automatically save document edits"
          modified={isModified('autoSave')}
          onReset={() => resetSetting('autoSave')}
        >
          <DsToggle
            checked={settings.autoSave}
            onChange={(autoSave) => updateSettings({ autoSave })}
            label="Auto Save"
          />
        </SettingRow>
      )}

      {matches('Editor Width', 'Horizontal reading space width', 'editorWidth') && (
        <SettingRow
          settingKey="editorWidth"
          label="Editor Width"
          description="Horizontal reading space width"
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
                  className="py-1 px-2.5 rounded-md text-xs font-medium capitalize transition-colors cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--ds-surface)' : 'transparent',
                    color: active ? 'var(--ds-fg)' : 'var(--ds-fg-muted)',
                    boxShadow: active ? 'var(--ds-ring)' : 'none',
                  }}
                >
                  {opt}
                </button>
              );
            })}
          </div>
        </SettingRow>
      )}

      {matches('Font Family', 'Editor font family typography', 'fontFamily') && (
        <SettingRow
          settingKey="fontFamily"
          label="Font Family"
          description="Editor font family typography"
          modified={isModified('fontFamily')}
          onReset={() => resetSetting('fontFamily')}
        >
          <FontPicker
            value={settings.fontFamily}
            onChange={(fontFamily) => updateSettings({ fontFamily })}
          />
        </SettingRow>
      )}

      {matches('Font Size', 'Editor font size', 'fontSize') && (
        <SettingRow
          settingKey="fontSize"
          label="Font Size"
          description="Editor font size"
          modified={isModified('fontSize')}
          onReset={() => resetSetting('fontSize')}
        >
          <DsInput
            type="text"
            aria-label="Font Size"
            value={settings.fontSize}
            onChange={(e) => updateSettings({ fontSize: e.target.value })}
            className="text-center"
            style={{ width: '80px', padding: '6px 8px', fontSize: 'var(--ds-text-sm)' }}
          />
        </SettingRow>
      )}

      {matches('Line Height', 'Line height multiplier', 'lineHeight') && (
        <SettingRow
          settingKey="lineHeight"
          label="Line Height"
          description="Line height multiplier"
          modified={isModified('lineHeight')}
          onReset={() => resetSetting('lineHeight')}
        >
          <DsInput
            type="text"
            aria-label="Line Height"
            value={settings.lineHeight}
            onChange={(e) => updateSettings({ lineHeight: e.target.value })}
            className="text-center"
            style={{ width: '80px', padding: '6px 8px', fontSize: 'var(--ds-text-sm)' }}
          />
        </SettingRow>
      )}

      {matches('Typewriter Mode', 'Vertical cursor centering', 'typewriterMode') && (
        <SettingRow
          settingKey="typewriterMode"
          label="Typewriter Mode"
          description="Vertical cursor centering"
          modified={isModified('typewriterMode')}
          onReset={() => resetSetting('typewriterMode')}
        >
          <DsToggle
            checked={settings.typewriterMode}
            onChange={(typewriterMode) => updateSettings({ typewriterMode })}
            label="Typewriter Mode"
          />
        </SettingRow>
      )}

      {matches('Spell Check', 'Native spell check', 'spellCheck') && (
        <SettingRow
          settingKey="spellCheck"
          label="Spell Check"
          description="Native spell check"
          modified={isModified('spellCheck')}
          onReset={() => resetSetting('spellCheck')}
        >
          <DsToggle
            checked={settings.spellCheck}
            onChange={(spellCheck) => updateSettings({ spellCheck })}
            label="Spell Check"
          />
        </SettingRow>
      )}

      {matches('Grammar Check', 'Offline grammar and spelling checking', 'grammarCheck') && (
        <SettingRow
          settingKey="grammarCheck"
          label="Grammar Check"
          description="Offline grammar and spelling checking"
          modified={isModified('grammarCheck')}
          onReset={() => resetSetting('grammarCheck')}
        >
          <DsToggle
            checked={settings.grammarCheck}
            onChange={(grammarCheck) => updateSettings({ grammarCheck })}
            label="Grammar Check"
          />
        </SettingRow>
      )}

      {matches('Grammar Dialect', 'American British Canadian Australian Indian', 'grammarDialect') && (
        <SettingRow
          settingKey="grammarDialect"
          label="Grammar Dialect"
          description="American British Canadian Australian Indian"
          modified={isModified('grammarDialect')}
          onReset={() => resetSetting('grammarDialect')}
        >
          <DsSelect
            aria-label="Grammar Dialect"
            value={settings.grammarDialect}
            onChange={(e) =>
              updateSettings({
                grammarDialect: e.target.value as Settings['grammarDialect'],
              })
            }
          >
            <option value="american">American</option>
            <option value="british">British</option>
            <option value="canadian">Canadian</option>
            <option value="australian">Australian</option>
            <option value="indian">Indian</option>
          </DsSelect>
        </SettingRow>
      )}

      {matches('Auto Correct', 'Capitalization and spacing while revising', 'autoCorrect') && (
        <SettingRow
          settingKey="autoCorrect"
          label="Auto Correct"
          description="Capitalization and spacing while revising"
          modified={isModified('autoCorrect')}
          onReset={() => resetSetting('autoCorrect')}
        >
          <DsToggle
            checked={settings.autoCorrect}
            onChange={(autoCorrect) => updateSettings({ autoCorrect })}
            label="Auto Correct"
          />
        </SettingRow>
      )}

      {matches('Smart Punctuation', 'Curly quotes, em dashes and ellipses while revising', 'smartPunctuation') && (
        <SettingRow
          settingKey="smartPunctuation"
          label="Smart Punctuation"
          description="Curly quotes, em dashes and ellipses while revising"
          modified={isModified('smartPunctuation')}
          onReset={() => resetSetting('smartPunctuation')}
        >
          <DsToggle
            checked={settings.smartPunctuation}
            onChange={(smartPunctuation) => updateSettings({ smartPunctuation })}
            label="Smart Punctuation"
          />
        </SettingRow>
      )}

      {matches('Track Changes', 'Record Revise edits as suggestions', 'trackChanges') && (
        <SettingRow
          settingKey="trackChanges"
          label="Track Changes"
          description="Record Revise edits as suggestions"
          modified={isModified('trackChanges')}
          onReset={() => resetSetting('trackChanges')}
        >
          <DsToggle
            checked={settings.trackChanges}
            onChange={(trackChanges) => updateSettings({ trackChanges })}
            label="Track Changes"
          />
        </SettingRow>
      )}

      {matches('Provenance', 'Highlight externally pasted text', 'showProvenance') && (
        <SettingRow
          settingKey="showProvenance"
          label="Paste Provenance"
          description="Highlight externally pasted text"
          modified={isModified('showProvenance')}
          onReset={() => resetSetting('showProvenance')}
        >
          <DsToggle
            checked={settings.showProvenance}
            onChange={(showProvenance) => updateSettings({ showProvenance })}
            label="Paste Provenance"
          />
        </SettingRow>
      )}
    </div>
  );
}
