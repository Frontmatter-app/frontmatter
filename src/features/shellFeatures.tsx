import React, { Suspense, lazy, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { SettingsModal } from '../settings/SettingsModal';
import { PromptDialog } from '../components/PromptDialog';
import { ActivityMonitorModal } from '../components/ActivityMonitorModal';
import { KeyboardShortcutsModal } from '../components/KeyboardShortcutsModal';
import { RepoPickerModal } from '../forge/RepoPickerModal';
import { useGitSync } from '../git/useGitSync';
import { useWorkspace } from '../workspace/WorkspaceProvider';
import { useProductivityTracker } from '../settings/metrics/useProductivityTracker';
import { useGlobalShortcuts } from '../keyboard/useGlobalShortcuts';
import { useMenuCommands } from '../menu/useMenuCommands';
import { useSettingsStore } from '../settings/settingsStore';
import type { FeatureContext, FeatureModule } from './types';

type ShellFeature = FeatureModule<FeatureContext, ReactNode>;

/**
 * Surfaces are rendered as a list, so each needs a stable key. Wrapping in a
 * keyed fragment keeps the key off the feature component's own props.
 */
const keyed = (id: string, node: ReactNode): ReactNode => (
  <React.Fragment key={id}>{node}</React.Fragment>
);

/**
 * Drawing and image annotation canvas, loaded on demand.
 */
const DrawingCanvasModal = lazy(() =>
  import('../drawing/DrawingCanvasModal').then((m) => ({ default: m.DrawingCanvasModal })),
);

/**
 * A hook cannot be called conditionally, so a headless feature contributes a
 * component that runs the hook and renders nothing. Removing the feature
 * removes the hook call.
 */
function headless(hook: () => void): () => null {
  return function HeadlessFeature() {
    hook();
    return null;
  };
}

function featureGate(id: string, children: ReactNode): ReactNode {
  return <FeatureGate id={id}>{children}</FeatureGate>;
}

function FeatureGate({ id, children }: { id: string; children: ReactNode }) {
  const enabled = useSettingsStore((s) => !(s.settings.disabledFeatures ?? []).includes(id));
  if (!enabled) return null;
  return <>{children}</>;
}

function ActivityMonitorFeature() {
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    const handler = () => setIsOpen(true);
    window.addEventListener('open-activity-monitor', handler);
    return () => window.removeEventListener('open-activity-monitor', handler);
  }, []);

  return <ActivityMonitorModal isOpen={isOpen} onClose={() => setIsOpen(false)} />;
}

function KeyboardShortcutsFeature() {
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        setIsOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  useEffect(() => {
    const handler = () => setIsOpen(true);
    window.addEventListener('open-keyboard-shortcuts', handler);
    return () => window.removeEventListener('open-keyboard-shortcuts', handler);
  }, []);

  return <KeyboardShortcutsModal isOpen={isOpen} onClose={() => setIsOpen(false)} />;
}

function RepoPickerFeature() {
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    const handler = () => setIsOpen(true);
    window.addEventListener('open-repo-picker', handler);
    return () => window.removeEventListener('open-repo-picker', handler);
  }, []);

  return <RepoPickerModal isOpen={isOpen} onClose={() => setIsOpen(false)} />;
}

function useGitSyncFeature() {
  const { workspacePath } = useWorkspace();
  const enabled = useSettingsStore((s) => s.settings.versionControl?.enabled);
  useGitSync(enabled ? workspacePath : null);
}

const ProductivityTracker = headless(useProductivityTracker);
const GlobalShortcuts = headless(useGlobalShortcuts);
const MenuCommands = headless(useMenuCommands);
const GitSync = headless(useGitSyncFeature);

/**
 * Shell-level features: overlays, modals, and headless background behaviour.
 *
 * `App` renders whatever this manifest yields and imports none of these
 * modules directly. Deleting an entry removes the surface and nothing else
 * breaks — enforced by the removal test in `manifest.test.ts`.
 */
export const shellFeatures: ShellFeature[] = [
  {
    id: 'settings',
    name: 'Settings',
    surface: () => keyed('settings', <SettingsModal />),
    selfTest: () => {
      if (typeof SettingsModal !== 'function') throw new Error('SettingsModal missing');
    },
  },
  {
    id: 'prompt-dialog',
    name: 'Prompt Dialogs',
    surface: () => keyed('prompt-dialog', <PromptDialog />),
    selfTest: () => {
      if (typeof PromptDialog !== 'function') throw new Error('PromptDialog missing');
    },
  },
  {
    id: 'activity-monitor',
    name: 'Activity Monitor',
    surface: () => keyed('activity-monitor', featureGate('activity-monitor', <ActivityMonitorFeature />)),
    selfTest: () => {
      if (typeof ActivityMonitorModal !== 'function') throw new Error('ActivityMonitorModal missing');
    },
  },
  {
    id: 'keyboard-shortcuts',
    name: 'Keyboard Shortcuts',
    surface: () => keyed('keyboard-shortcuts', <KeyboardShortcutsFeature />),
    selfTest: () => {
      if (typeof KeyboardShortcutsModal !== 'function') throw new Error('KeyboardShortcutsModal missing');
    },
  },
  {
    id: 'repo-picker',
    name: 'Repository Picker',
    surface: () => keyed('repo-picker', <RepoPickerFeature />),
    selfTest: () => {
      if (typeof RepoPickerModal !== 'function') throw new Error('RepoPickerModal missing');
    },
  },
  {
    id: 'drawing-canvas',
    name: 'Drawing Canvas',
    surface: () =>
      keyed(
        'drawing-canvas',
        featureGate(
          'drawing-canvas',
          <Suspense fallback={null}>
            <DrawingCanvasModal />
          </Suspense>,
        ),
      ),
    selfTest: () => {
      if (!DrawingCanvasModal || typeof DrawingCanvasModal !== 'object') {
        throw new Error('DrawingCanvasModal lazy wrapper missing');
      }
    },
  },
  {
    id: 'productivity-metrics',
    name: 'Productivity Metrics',
    surface: () => keyed('productivity-metrics', featureGate('productivity-metrics', <ProductivityTracker />)),
    selfTest: () => {
      if (typeof useProductivityTracker !== 'function') {
        throw new Error('useProductivityTracker missing');
      }
    },
  },
  {
    id: 'git-sync',
    name: 'Git Sync',
    surface: () => keyed('git-sync', <GitSync />),
    selfTest: () => {
      if (typeof useGitSync !== 'function') {
        throw new Error('useGitSync missing');
      }
    },
  },
  {
    id: 'menu-commands',
    name: 'Application Menu Commands',
    surface: () => keyed('menu-commands', <MenuCommands />),
    selfTest: () => {
      if (typeof useMenuCommands !== 'function') {
        throw new Error('useMenuCommands missing');
      }
    },
  },
  {
    id: 'global-shortcuts',
    name: 'Global Shortcuts',
    surface: () => keyed('global-shortcuts', <GlobalShortcuts />),
    selfTest: () => {
      if (typeof useGlobalShortcuts !== 'function') {
        throw new Error('useGlobalShortcuts missing');
      }
    },
  },
];
