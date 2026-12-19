import React from 'react';
import { WorkspaceProvider, useWorkspace } from './workspace/WorkspaceProvider';
import { DesktopLayout } from './layout/DesktopLayout';
import { SkeletonApp } from './design/SkeletonLoader';

import { useSettingsStore } from './settings/settingsStore';
import { createRegistry } from './features/registry';
import { shellFeatures } from './features/shellFeatures';
import { useGitSync } from './git/useGitSync';
import { WelcomeScreen } from './workspace/WelcomeScreen';
import { RepoPickerModal } from './forge/RepoPickerModal';
import { invoke } from './filesystem/tauriCommands';

// Built once at module scope: the manifest is static, so the resolved graph is
// too. `App` imports no feature module directly — removing a feature from the
// manifest removes it from the shell.
const shell = createRegistry<Record<string, unknown>, React.ReactNode>(shellFeatures);
if (shell.skipped.length > 0) {
  console.warn('[features] shell features disabled:', shell.skipped);
}

function MainApp() {
  const { isInitializing, workspacePath, openWorkspace } = useWorkspace();
  const { settings } = useSettingsStore();
  const [cloneOpen, setCloneOpen] = React.useState(false);

  // Mounted here, not in a panel: both sidebars read the git store, and neither
  // may be the one whose visibility decides whether it stays current.
  useGitSync(settings.versionControl?.enabled ? workspacePath : null);

  if (isInitializing) {
    return <SkeletonApp />;
  }

  if (!workspacePath) {
    return (
      <>
        <WelcomeScreen
          onOpenFolder={() => { void openWorkspace(); }}
          onClone={() => setCloneOpen(true)}
          onNewSpace={async () => {
            const folder = await invoke<string | null>('pick_folder');
            if (!folder) return;
            const result = await invoke<{ path: string; is_valid: boolean } | null>('open_workspace', { path: folder });
            if (result?.is_valid) {
              await invoke('save_last_workspace', { path: result.path });
              window.location.reload();
            }
          }}
        />
        <RepoPickerModal isOpen={cloneOpen} onClose={() => setCloneOpen(false)} />
      </>
    );
  }

  const iconStyleClass = `icon-style-${settings.iconStyle || 'clean'}`;

  return (
    <div
      className={`min-h-screen h-screen w-screen bg-[var(--editor-secondary-bg)] text-[var(--editor-text-color)] selection:bg-blue-100 flex flex-col overflow-hidden ${iconStyleClass}`}
      style={{
        fontFamily: settings.fontFamily || 'var(--editor-font-family)',
        transition: 'background-color 0.3s ease, color 0.3s ease',
      }}
    >
      <DesktopLayout />
      {shell.surfaces()}
    </div>
  );
}

export default function App() {
  return (
    <WorkspaceProvider>
      <MainApp />
    </WorkspaceProvider>
  );
}
