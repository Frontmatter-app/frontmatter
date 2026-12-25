import React, { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { listen } from '@tauri-apps/api/event';
import { useSettingsStore } from './settingsStore';
import {
  SETTINGS_NAV,
  findCategory,
  resolveActiveCategory,
  searchSettingsNav,
  visibleSettingsNav,
} from './settingsNav';
import '../design/system.css';
import { JsonSettingsEditor } from './components/JsonSettingsEditor';
import { SettingsCategorySidebar } from './components/SettingsCategorySidebar';
import { SettingsModalHeader } from './components/SettingsModalHeader';
import { EditorSettings } from './components/sections/EditorSettings';
import { AppearanceSettings } from './components/sections/AppearanceSettings';
import { LivePreviewSettings } from './components/sections/LivePreviewSettings';
import { LocalModelSettings } from './components/sections/LocalModelSettings';
import { VersionControlSettings } from './components/sections/VersionControlSettings';
import { AdvancedSettings } from './components/sections/AdvancedSettings';

interface SettingsModalProps { onClose?: () => void; }

export function SettingsModal({ onClose }: SettingsModalProps) {
  const { t } = useTranslation();
  const { settings, updateSettings, isSettingsOpen, activeSettingsCategory, openSettings, closeSettings } = useSettingsStore();

  const [searchQuery, setSearchQuery] = useState('');
  const [mode, setMode] = useState<'ui' | 'json'>('ui');
  const [jsonText, setJsonText] = useState('');
  const [jsonError, setJsonError] = useState<string | null>(null);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    listen('menu-settings', () => openSettings('editor')).then(fn => { unlisten = fn; });
    return () => { if (unlisten) unlisten(); };
  }, [openSettings]);

  useEffect(() => {
    try {
      if (jsonText) { const parsed = JSON.parse(jsonText); if (JSON.stringify(parsed) !== JSON.stringify(settings)) setJsonText(JSON.stringify(settings, null, 2)); }
      else setJsonText(JSON.stringify(settings, null, 2));
    } catch { setJsonText(JSON.stringify(settings, null, 2)); setJsonError(null); }
  }, [settings]);

  useEffect(() => { if (isSettingsOpen) { setJsonText(JSON.stringify(settings, null, 2)); setJsonError(null); } }, [isSettingsOpen]);

  if (!isSettingsOpen) return null;

  const matches = (label: string, desc: string, key?: string) => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return label.toLowerCase().includes(q) || desc.toLowerCase().includes(q) || (key && key.toLowerCase().includes(q));
  };

  const availableNav = visibleSettingsNav(SETTINGS_NAV);
  const localizedNav = availableNav.map((group) => ({
    ...group,
    label: t(`settings.groups.${group.id}` as 'settings.groups.workspace', { defaultValue: group.label }),
    categories: group.categories.map((cat) => ({
      ...cat,
      label: t(`settings.categories.${cat.id}.label` as 'settings.categories.editor.label', { defaultValue: cat.label }),
      description: t(`settings.categories.${cat.id}.description` as 'settings.categories.editor.description', { defaultValue: cat.description }),
    })),
  }));
  const navGroups = searchSettingsNav(localizedNav, searchQuery);
  const activeCategory = resolveActiveCategory(navGroups, activeSettingsCategory);
  const activeSpec = activeCategory ? findCategory(localizedNav, activeCategory) : undefined;

  const handleJsonChange = (val: string) => {
    setJsonText(val);
    try {
      const parsed = JSON.parse(val);
      if (typeof parsed === 'object' && parsed !== null) {
        const requiredKeys = ['autoSave', 'themeType', 'editorWidth', 'fontFamily', 'fontSize', 'lineHeight'];
        const missing = requiredKeys.filter(k => !(k in parsed));
        if (missing.length > 0) { setJsonError(t('settings.json.missingKeys', { keys: missing.join(', ') })); return; }
        updateSettings(parsed); setJsonError(null);
      } else { setJsonError(t('settings.json.mustBeObject')); }
    } catch (e: any) { setJsonError(e.message || t('settings.json.invalidSyntax')); }
  };

  const sectionProps = { matches };

  const renderSection = () => {
    switch (activeCategory) {
      case 'editor': return <EditorSettings {...sectionProps} />;
      case 'appearance': return <AppearanceSettings {...sectionProps} />;
      case 'preview': return <LivePreviewSettings matches={matches} />;
      case 'localModel': return <LocalModelSettings />;
      case 'versionControl': return <VersionControlSettings {...sectionProps} />;
      case 'advanced': return <AdvancedSettings {...sectionProps} />;
      default: return null;
    }
  };

  return (
    <div
      className="ds-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          closeSettings();
          onClose?.();
        }
      }}
    >
      <div className="ds-modal ds-modal--wide" role="dialog" aria-modal="true" aria-label={t('settings.title')} style={{ height: '82vh', maxHeight: '720px' }}>
        <SettingsModalHeader
          mode={mode}
          searchQuery={searchQuery}
          onModeChange={setMode}
          onSearchChange={setSearchQuery}
          onClose={() => { closeSettings(); onClose?.(); }}
        />

        <div className="flex-1 flex gap-4 overflow-hidden w-full px-6 py-4 min-h-0">
          {mode === 'ui' && (
            <SettingsCategorySidebar
              groups={navGroups}
              activeCategory={activeCategory}
              searchQuery={searchQuery}
              onSelectCategory={openSettings}
            />
          )}

          <div className="flex-1 overflow-y-auto min-w-0 pr-2">
            {mode === 'ui' ? (
              <div className="max-w-3xl flex flex-col gap-3">
                {activeSpec && (
                  <header className="pb-2 border-b" style={{ borderColor: 'var(--ds-border-soft)' }}>
                    <h2 className="ds-modal__title" style={{ fontSize: 'var(--ds-text-lg)' }}>{activeSpec.label}</h2>
                  </header>
                )}
                {renderSection()}
              </div>
            ) : (
              <JsonSettingsEditor
                jsonText={jsonText}
                jsonError={jsonError}
                onJsonChange={handleJsonChange}
                onResetAll={(next) => { updateSettings(next); setJsonText(JSON.stringify(next, null, 2)); setJsonError(null); }}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
