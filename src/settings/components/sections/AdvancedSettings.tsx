import React from 'react';
import { RotateCcw } from 'lucide-react';
import { DsButton, DsToggle } from '../../../design/components';
import { DEFAULT_SETTINGS, useSettingsStore } from '../../settingsStore';

interface Props {
  matches: (label: string, desc: string, key?: string) => boolean;
}

interface FeatureItem {
  id: string;
  label: string;
  checked: boolean;
  modified: boolean;
  onToggle: (next: boolean) => void;
}

interface FeatureGroup {
  title: string;
  items: FeatureItem[];
}

export function AdvancedSettings({ matches }: Props) {
  const { settings, updateSettings } = useSettingsStore();
  const disabled = settings.disabledFeatures ?? [];

  const isRegistryEnabled = (id: string) => !disabled.includes(id);

  const toggleRegistryFeature = (id: string, next: boolean) => {
    const current = new Set(disabled);
    if (next) {
      current.delete(id);
    } else {
      current.add(id);
    }
    updateSettings({ disabledFeatures: Array.from(current) });
  };

  // Only features that do not already have a dedicated toggle in another tab.
  const groups: FeatureGroup[] = [
    {
      title: 'Editor',
      items: [
        {
          id: 'inline-preview',
          label: 'Inline Preview',
          checked: isRegistryEnabled('inline-preview'),
          modified: !isRegistryEnabled('inline-preview'),
          onToggle: (next) => toggleRegistryFeature('inline-preview', next),
        },
        {
          id: 'focus-mode',
          label: 'Focus Mode',
          checked: isRegistryEnabled('focus-mode'),
          modified: !isRegistryEnabled('focus-mode'),
          onToggle: (next) => toggleRegistryFeature('focus-mode', next),
        },
        {
          id: 'annotations',
          label: 'Annotations',
          checked: isRegistryEnabled('annotations'),
          modified: !isRegistryEnabled('annotations'),
          onToggle: (next) => toggleRegistryFeature('annotations', next),
        },
        {
          id: 'references',
          label: 'References & Transclusions',
          checked: isRegistryEnabled('references'),
          modified: !isRegistryEnabled('references'),
          onToggle: (next) => toggleRegistryFeature('references', next),
        },
        {
          id: 'frontmatterCodeEnabled',
          label: 'Frontmatter Code Playgrounds',
          checked: settings.frontmatterCodeEnabled && isRegistryEnabled('frontmatter-code'),
          modified:
            settings.frontmatterCodeEnabled !== DEFAULT_SETTINGS.frontmatterCodeEnabled ||
            !isRegistryEnabled('frontmatter-code'),
          onToggle: (next) => {
            updateSettings({ frontmatterCodeEnabled: next });
            toggleRegistryFeature('frontmatter-code', next);
          },
        },
      ],
    },
    {
      title: 'Workspace',
      items: [
        {
          id: 'drawing-canvas',
          label: 'Drawing Canvas',
          checked: isRegistryEnabled('drawing-canvas'),
          modified: !isRegistryEnabled('drawing-canvas'),
          onToggle: (next) => toggleRegistryFeature('drawing-canvas', next),
        },
        {
          id: 'activity-monitor',
          label: 'Activity Monitor',
          checked: isRegistryEnabled('activity-monitor'),
          modified: !isRegistryEnabled('activity-monitor'),
          onToggle: (next) => toggleRegistryFeature('activity-monitor', next),
        },
        {
          id: 'productivity-metrics',
          label: 'Productivity Metrics',
          checked: isRegistryEnabled('productivity-metrics'),
          modified: !isRegistryEnabled('productivity-metrics'),
          onToggle: (next) => toggleRegistryFeature('productivity-metrics', next),
        },
      ],
    },
  ];

  const anyModified = groups.some((g) => g.items.some((item) => item.modified));

  const resetAll = () => {
    updateSettings({
      disabledFeatures: [],
      frontmatterCodeEnabled: DEFAULT_SETTINGS.frontmatterCodeEnabled,
    });
  };

  return (
    <div className="flex flex-col gap-4">
      {groups.map((group) => {
        const visibleItems = group.items.filter((item) =>
          matches(item.label, '', item.id),
        );
        if (visibleItems.length === 0) return null;

        return (
          <section key={group.title} className="flex flex-col gap-1.5">
            <h3
              className="text-[11px] font-medium uppercase tracking-wider px-1 m-0"
              style={{ color: 'var(--ds-fg-meta)' }}
            >
              {group.title}
            </h3>
            <div
              className="rounded-xl border theme-divide overflow-hidden"
              style={{
                backgroundColor: 'var(--ds-surface)',
                borderColor: 'var(--ds-border)',
              }}
            >
              {visibleItems.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-4 px-4 py-3"
                >
                  <span
                    className="text-sm font-medium select-none"
                    style={{ color: 'var(--ds-fg)' }}
                  >
                    {item.label}
                  </span>
                  <DsToggle
                    checked={item.checked}
                    onChange={item.onToggle}
                    label={item.label}
                  />
                </div>
              ))}
            </div>
          </section>
        );
      })}

      {anyModified && (
        <div className="flex justify-end pt-1">
          <DsButton variant="ghost" size="sm" onClick={resetAll}>
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Reset defaults
          </DsButton>
        </div>
      )}
    </div>
  );
}
