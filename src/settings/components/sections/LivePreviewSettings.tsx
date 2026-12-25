import React from 'react';
import { useTranslation } from 'react-i18next';
import { DsToggle } from '../../../design/components';
import { useSettingsStore, DEFAULT_LIVE_PREVIEW, DEFAULT_LIVE_PREVIEW_HIDE_SYNTAX } from '../../settingsStore';
import type { LivePreviewElementKey, LivePreviewHideSyntaxKey } from '../../settingsStore';
import { SettingRow } from '../SettingRow';

interface Props {
  matches: (label: string, desc: string, key?: string) => boolean;
}

const ITEMS: { key: LivePreviewElementKey; label: string; desc: string }[] = [
  { key: 'headings', label: 'Headings', desc: 'ATX headings' },
  { key: 'bold', label: 'Bold', desc: 'Bold text' },
  { key: 'italic', label: 'Italic', desc: 'Italic text' },
  { key: 'strikethrough', label: 'Strikethrough', desc: 'Strikethrough text' },
  { key: 'inlineCode', label: 'Inline Code', desc: 'Inline code' },
  { key: 'links', label: 'Links', desc: 'Markdown links' },
  { key: 'images', label: 'Images', desc: 'Inline images' },
  { key: 'checkboxes', label: 'Checkboxes', desc: 'Task checkboxes' },
  { key: 'tables', label: 'Tables', desc: 'Markdown tables' },
  { key: 'fencedCode', label: 'Code Blocks', desc: 'Fenced code blocks' },
  { key: 'math', label: 'Math', desc: 'KaTeX math' },
  { key: 'diagrams', label: 'Diagrams', desc: 'Mermaid diagrams' },
  { key: 'blockquotes', label: 'Blockquotes', desc: 'Quoted lines' },
  { key: 'blockTags', label: 'Custom Block Tags', desc: 'Custom tags' },
];

export function LivePreviewSettings({ matches }: Props) {
  const { t } = useTranslation();
  const { settings, updateSettings } = useSettingsStore();
  const livePreview = settings.livePreview;

  const canHideSyntax = (key: LivePreviewElementKey): key is LivePreviewHideSyntaxKey =>
    key !== 'tables' && key !== 'fencedCode' && key !== 'diagrams';

  const setEnabled = (key: LivePreviewElementKey, checked: boolean) => {
    updateSettings({
      livePreview: { ...livePreview, [key]: checked },
    });
  };

  const toggleHideSyntax = (key: LivePreviewHideSyntaxKey) => {
    updateSettings({
      livePreview: {
        ...livePreview,
        hideSyntax: {
          ...livePreview.hideSyntax,
          [key]: !livePreview.hideSyntax[key],
        },
      },
    });
  };

  const isModified = (key: LivePreviewElementKey) =>
    livePreview[key] !== DEFAULT_LIVE_PREVIEW[key] ||
    (canHideSyntax(key) && livePreview.hideSyntax[key] !== DEFAULT_LIVE_PREVIEW_HIDE_SYNTAX[key]);

  const resetSetting = (key: LivePreviewElementKey) => {
    updateSettings({
      livePreview: {
        ...livePreview,
        [key]: DEFAULT_LIVE_PREVIEW[key],
        hideSyntax: canHideSyntax(key)
          ? {
              ...livePreview.hideSyntax,
              [key]: DEFAULT_LIVE_PREVIEW_HIDE_SYNTAX[key],
            }
          : livePreview.hideSyntax,
      },
    });
  };

  return (
    <div className="flex flex-col">
      {ITEMS.map(({ key, desc }) => {
        const label = t(`settings.livePreview.items.${key}`);
        return matches(label, desc, `livePreview.${key}`) ? (
          <SettingRow
            key={key}
            settingKey={`livePreview.${key}`}
            label={label}
            description={desc}
            modified={isModified(key)}
            onReset={() => resetSetting(key)}
          >
            <div className="flex items-center gap-3">
              {canHideSyntax(key) && (
                <button
                  type="button"
                  onClick={() => livePreview[key] && toggleHideSyntax(key)}
                  disabled={!livePreview[key]}
                  aria-pressed={livePreview.hideSyntax[key]}
                  className="px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  style={{
                    backgroundColor: livePreview.hideSyntax[key]
                      ? 'var(--ds-tint-strong)'
                      : 'var(--ds-surface-sunken)',
                    color: livePreview.hideSyntax[key]
                      ? 'var(--ds-primary)'
                      : 'var(--ds-fg-muted)',
                    boxShadow: 'var(--ds-ring)',
                  }}
                >
                  {t('settings.livePreview.hideSyntax')}
                </button>
              )}
              <DsToggle
                checked={livePreview[key]}
                onChange={(checked) => setEnabled(key, checked)}
                label={label}
              />
            </div>
          </SettingRow>
        ) : null;
      })}
    </div>
  );
}
