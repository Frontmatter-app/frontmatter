import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { TitleBar } from './TitleBar';
import { useSettingsStore } from '../settings/settingsStore';
import { useDirtyDocsStore, useSaveStatusStore } from '../yjs/DocumentRegistry';
import { useGitStore } from '../git/gitStore';

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn().mockResolvedValue(false),
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: vi.fn(() => ({
    setEffects: vi.fn().mockResolvedValue(undefined),
  })),
  Effect: { Titlebar: 'titlebar' },
  EffectState: { FollowsWindowActiveState: 'follows' },
}));

const mockWorkspaceState = {
  currentDocumentId: null as string | null,
  documents: [] as Array<{ id: string; title: string }>,
};
const mockOpenDocument = vi.fn();
vi.mock('../workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({
    ...mockWorkspaceState,
    openDocument: mockOpenDocument,
  }),
}));

const mockShowNativeContextMenu = vi.fn();
vi.mock('../menu/nativeContextMenu', () => ({
  showNativeContextMenu: (...args: any[]) => mockShowNativeContextMenu(...args),
}));

describe('TitleBar Settings Menu', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWorkspaceState.currentDocumentId = null;
    mockWorkspaceState.documents = [];
    useDirtyDocsStore.setState({ dirtyDocs: new Set() });
    useSaveStatusStore.setState({ statusByDoc: {}, errorByDoc: {} });
    useGitStore.setState({ repoStatus: 'unknown', status: null });
  });

  it('renders the settings menu button', () => {
    render(<TitleBar />);
    const button = screen.getByLabelText('Settings menu');
    expect(button).toBeInTheDocument();
  });

  it('opens native OS context menu when clicked', () => {
    render(<TitleBar />);
    const button = screen.getByLabelText('Settings menu');
    fireEvent.click(button);

    expect(mockShowNativeContextMenu).toHaveBeenCalledTimes(1);
    const items = mockShowNativeContextMenu.mock.calls[0][0];
    const labels = items.map((i: any) => i.label).filter(Boolean);
    expect(labels).toContain('Preferences...');
    expect(labels).toContain('Activity Monitor');
    expect(labels).toContain('Keyboard Shortcuts');
    expect(labels).not.toContain('Check for Updates...');
  });

  it('opens preferences when Preferences option is selected', () => {
    const openSettingsSpy = vi.spyOn(useSettingsStore.getState(), 'openSettings');
    render(<TitleBar />);
    fireEvent.click(screen.getByLabelText('Settings menu'));

    const items = mockShowNativeContextMenu.mock.calls[0][0];
    const prefItem = items.find((i: any) => i.id === 'settings_preferences');
    prefItem.onSelect();

    expect(openSettingsSpy).toHaveBeenCalledWith('general');
  });

  it('does not offer a fake update checker', () => {
    render(<TitleBar />);
    fireEvent.click(screen.getByLabelText('Settings menu'));

    const items = mockShowNativeContextMenu.mock.calls[0][0];
    expect(items.find((i: any) => i.id === 'settings_check_updates')).toBeUndefined();
  });

  it('opens Activity Monitor modal when open-activity-monitor event is dispatched', () => {
    render(<TitleBar />);
    act(() => {
      window.dispatchEvent(new CustomEvent('open-activity-monitor'));
    });

    expect(screen.getByRole('dialog', { name: 'Activity Monitor' })).toBeInTheDocument();
  });

  it('shows disk dirty state separately from uncommitted git state', () => {
    mockWorkspaceState.currentDocumentId = 'doc-1';
    mockWorkspaceState.documents = [{ id: 'doc-1', title: 'Chapter 1' }];
    useGitStore.setState({
      repoStatus: 'repo',
      status: { branch: 'main', ahead: 1, behind: 0, dirty: true, entries: [{ path: 'a.md', staged: false, status: 'M' }] },
    });

    render(<TitleBar />);
    expect(screen.getByText('Uncommitted · ↑1')).toBeInTheDocument();
    expect(screen.queryByLabelText('Unsaved changes')).not.toBeInTheDocument();

    act(() => {
      useDirtyDocsStore.getState().setDirty('doc-1', true);
    });
    expect(screen.getByLabelText('Unsaved changes')).toBeInTheDocument();

    act(() => {
      useSaveStatusStore.getState().setStatus('doc-1', 'saving');
    });
    expect(screen.getByText('Saving…')).toBeInTheDocument();

    act(() => {
      useSaveStatusStore.getState().setStatus('doc-1', 'error', 'Permission denied');
    });
    expect(screen.getByText('Save failed')).toHaveAttribute('title', 'Permission denied');
  });
});
