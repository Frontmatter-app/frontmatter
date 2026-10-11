import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { TitleBar } from './TitleBar';
import { useSettingsStore } from '../settings/settingsStore';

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

const mockOpenDocument = vi.fn();
vi.mock('../workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({
    currentDocumentId: null,
    documents: [],
    openDocument: mockOpenDocument,
  }),
}));

describe('TitleBar Settings Menu', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the settings menu button', () => {
    render(<TitleBar />);
    const button = screen.getByLabelText('Settings menu');
    expect(button).toBeInTheDocument();
  });

  it('opens the settings menu when clicked with design system menu items', () => {
    render(<TitleBar />);
    const button = screen.getByLabelText('Settings menu');
    fireEvent.click(button);

    const menu = screen.getByRole('menu');
    expect(menu).toBeInTheDocument();
    expect(menu.querySelector('.ds-menu__label')?.textContent).toBe('Frontmatter');
    expect(screen.getByRole('menuitem', { name: /preferences/i })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /activity monitor/i })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /keyboard shortcuts/i })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /check for updates/i })).toBeInTheDocument();
  });

  it('opens Activity Monitor modal when Activity Monitor is clicked', () => {
    render(<TitleBar />);
    fireEvent.click(screen.getByLabelText('Settings menu'));

    const activityItem = screen.getByRole('menuitem', { name: /activity monitor/i });
    fireEvent.click(activityItem);

    expect(screen.getByRole('dialog', { name: 'Activity Monitor' })).toBeInTheDocument();
  });

  it('opens Activity Monitor modal when open-activity-monitor event is dispatched', () => {
    render(<TitleBar />);
    act(() => {
      window.dispatchEvent(new CustomEvent('open-activity-monitor'));
    });

    expect(screen.getByRole('dialog', { name: 'Activity Monitor' })).toBeInTheDocument();
  });

  it('opens preferences when Preferences is clicked', () => {
    const openSettingsSpy = vi.spyOn(useSettingsStore.getState(), 'openSettings');
    render(<TitleBar />);
    fireEvent.click(screen.getByLabelText('Settings menu'));

    const prefsItem = screen.getByRole('menuitem', { name: /preferences/i });
    fireEvent.click(prefsItem);

    expect(openSettingsSpy).toHaveBeenCalledWith('general');
  });

  it('opens updates settings when Check for Updates is clicked', () => {
    const openSettingsSpy = vi.spyOn(useSettingsStore.getState(), 'openSettings');
    render(<TitleBar />);
    fireEvent.click(screen.getByLabelText('Settings menu'));

    const updatesItem = screen.getByRole('menuitem', { name: /check for updates/i });
    fireEvent.click(updatesItem);

    expect(openSettingsSpy).toHaveBeenCalledWith('updates');
  });

  it('closes settings menu when Escape is pressed', () => {
    render(<TitleBar />);
    const button = screen.getByLabelText('Settings menu');
    fireEvent.click(button);
    expect(screen.getByRole('menu')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
