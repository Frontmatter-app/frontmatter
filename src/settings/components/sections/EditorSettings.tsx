import React from 'react';
import { Type } from 'lucide-react';
import { useSettingsStore, DEFAULT_SETTINGS, Settings } from '../../settingsStore';
import { SettingRow } from '../SettingRow';
import { FontPicker } from '../FontPicker';

interface Props {
  matches: (label: string, desc: string, key?: string) => boolean;
}

export function EditorSettings({ matches }: Props) {
  const { settings, updateSettings } = useSettingsStore();
  const isModified = (key: keyof Settings) => JSON.stringify(settings[key]) !== JSON.stringify(DEFAULT_SETTINGS[key]);
  const resetSetting = (key: keyof Settings) => updateSettings({ [key]: DEFAULT_SETTINGS[key] });

  const Toggle = ({ settingKey }: { settingKey: keyof Settings }) => (
    <button
      onClick={() => updateSettings({ [settingKey]: !settings[settingKey] } as any)}
      className="cursor-pointer py-1.5 px-3 theme-bg-subtle border theme-border rounded-xl font-medium text-xs flex items-center gap-2 select-none theme-hover-bg-warm theme-hover-border"
    >
      <span className={`w-2 h-2 rounded-full ${settings[settingKey] ? 'theme-bg-success' : 'theme-bg-meta'}`} />
      {settings[settingKey] ? 'Enabled' : 'Disabled'}
    </button>
  );

  const NumberInput = ({ settingKey }: { settingKey: keyof Settings }) => (
    <input
      type="text"
      value={settings[settingKey] as string}
      onChange={(e) => updateSettings({ [settingKey]: e.target.value } as any)}
      className="p-1.5 text-xs theme-bg-subtle border theme-border rounded-xl outline-none text-center max-w-[80px]"
    />
  );

  return (
    <div>
      <h3 className="text-base font-bold mb-4 flex items-center gap-2">
        <Type className="w-5 h-5 text-[var(--editor-link-color)]" />
        Text Editor Configuration
      </h3>

      {matches('Font Family', 'Editor font family typography', 'fontFamily') && (
        <SettingRow settingKey="fontFamily" label="Editor: Font Family" description="Choose the editor font from all fonts installed on your computer." modified={isModified('fontFamily')} onReset={() => resetSetting('fontFamily')}>
          <FontPicker value={settings.fontFamily} onChange={(fontFamily) => updateSettings({ fontFamily })} />
        </SettingRow>
      )}

      {matches('Font Size', 'Editor font size', 'fontSize') && (
        <SettingRow settingKey="fontSize" label="Editor: Font Size" description="Controls the general font size in pixels for content character styling." modified={isModified('fontSize')} onReset={() => resetSetting('fontSize')}>
          <NumberInput settingKey="fontSize" />
        </SettingRow>
      )}

      {matches('Line Height', 'Line height multiplier', 'lineHeight') && (
        <SettingRow settingKey="lineHeight" label="Editor: Line Height" description="Controls the vertical spacing multiplier for readable editor line flow." modified={isModified('lineHeight')} onReset={() => resetSetting('lineHeight')}>
          <NumberInput settingKey="lineHeight" />
        </SettingRow>
      )}

      {matches('Typewriter Mode', 'Vertical cursor centering centering', 'typewriterMode') && (
        <SettingRow settingKey="typewriterMode" label="Editor: Typewriter Mode" description="Forces the cursor line to remain centered vertically inside the viewport canvas." modified={isModified('typewriterMode')} onReset={() => resetSetting('typewriterMode')}>
          <Toggle settingKey="typewriterMode" />
        </SettingRow>
      )}

      {matches('Spell Check', 'Native spell check', 'spellCheck') && (
        <SettingRow settingKey="spellCheck" label="Editor: Spell Check" description="Uses the dictionary already on this laptop: underlines, right-click suggestions, and Learn Spelling." modified={isModified('spellCheck')} onReset={() => resetSetting('spellCheck')}>
          <Toggle settingKey="spellCheck" />
        </SettingRow>
      )}

      {matches('Grammar Check', 'Offline grammar and spelling checking', 'grammarCheck') && (
        <SettingRow settingKey="grammarCheck" label="Editor: Grammar Check" description="Checks grammar while revising. Spelling comes from the laptop dictionary when that is available. Runs entirely on this machine — nothing you write is sent anywhere." modified={isModified('grammarCheck')} onReset={() => resetSetting('grammarCheck')}>
          <Toggle settingKey="grammarCheck" />
        </SettingRow>
      )}

      {matches('Grammar Dialect', 'American British Canadian Australian Indian', 'grammarDialect') && (
        <SettingRow settingKey="grammarDialect" label="Editor: Grammar Dialect" description="Which English Harper uses for grammar and, when the laptop dictionary is unavailable, spelling." modified={isModified('grammarDialect')} onReset={() => resetSetting('grammarDialect')}>
          <select
            value={settings.grammarDialect}
            onChange={(e) => updateSettings({ grammarDialect: e.target.value as typeof settings.grammarDialect })}
            className="p-1.5 text-xs theme-bg-subtle border theme-border rounded-xl outline-none"
          >
            <option value="american">American</option>
            <option value="british">British</option>
            <option value="canadian">Canadian</option>
            <option value="australian">Australian</option>
            <option value="indian">Indian</option>
          </select>
        </SettingRow>
      )}

      {matches('Track Changes', 'Record Revise edits as suggestions', 'trackChanges') && (
        <SettingRow settingKey="trackChanges" label="Editor: Track Changes" description="In Revise, record edits as suggestions you can accept or reject. Off by default so revising is ordinary editing." modified={isModified('trackChanges')} onReset={() => resetSetting('trackChanges')}>
          <Toggle settingKey="trackChanges" />
        </SettingRow>
      )}

      {matches('Provenance', 'Highlight externally pasted text', 'showProvenance') && (
        <SettingRow settingKey="showProvenance" label="Editor: Provenance" description="Highlights externally pasted text. Edited words return to the default text color." modified={isModified('showProvenance')} onReset={() => resetSetting('showProvenance')}>
          <Toggle settingKey="showProvenance" />
        </SettingRow>
      )}

      {matches('Auto Correct', 'Capitalization and spacing while revising', 'autoCorrect') && (
        <SettingRow settingKey="autoCorrect" label="Editor: Auto Correct" description="In Revise mode, capitalizes the start of a sentence, raises a lone i, and removes a stray double space." modified={isModified('autoCorrect')} onReset={() => resetSetting('autoCorrect')}>
          <Toggle settingKey="autoCorrect" />
        </SettingRow>
      )}

      {matches('Smart Punctuation', 'Curly quotes, em dashes and ellipses while revising', 'smartPunctuation') && (
        <SettingRow settingKey="smartPunctuation" label="Editor: Smart Punctuation" description="In Revise mode, converts straight quotes to curly ones, a double hyphen to an em dash, and three dots to an ellipsis." modified={isModified('smartPunctuation')} onReset={() => resetSetting('smartPunctuation')}>
          <Toggle settingKey="smartPunctuation" />
        </SettingRow>
      )}
    </div>
  );
}
