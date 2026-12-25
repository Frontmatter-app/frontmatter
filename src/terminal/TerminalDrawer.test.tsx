import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TerminalDrawer } from './TerminalDrawer';
import { FakeTerminalAdapter } from './fakeTerminalAdapter';
import { useChromeStore } from '../layout/chromeStore';

const mockOpen = vi.fn();
const mockWrite = vi.fn();
const mockWriteln = vi.fn();
const mockClear = vi.fn();
const mockFocus = vi.fn();
const mockDispose = vi.fn();
let dataCallback: ((data: string) => void) | null = null;

vi.mock('@xterm/xterm', () => ({
  Terminal: class MockTerminal {
    cols = 80;
    rows = 24;
    options: Record<string, unknown> = {};
    loadAddon = vi.fn();
    open = mockOpen;
    write = mockWrite;
    writeln = mockWriteln;
    clear = mockClear;
    focus = mockFocus;
    dispose = mockDispose;
    onData = (cb: (data: string) => void) => {
      dataCallback = cb;
      return { dispose: vi.fn() };
    };
    onResize = () => ({ dispose: vi.fn() });
  },
}));

vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class MockFitAddon {
    fit = vi.fn();
  },
}));

vi.mock('@xterm/addon-web-links', () => ({
  WebLinksAddon: class MockWebLinksAddon {},
}));

vi.mock('../workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({ workspacePath: '/tmp/my-notes' }),
}));

describe('TerminalDrawer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dataCallback = null;
    useChromeStore.setState({ terminalVisible: false, terminalHeight: 260 });
  });

  it('renders nothing when closed', () => {
    const port = new FakeTerminalAdapter();
    render(<TerminalDrawer port={port} />);
    expect(screen.queryByLabelText('Terminal')).not.toBeInTheDocument();
    expect(port.spawned).toHaveLength(0);
  });

  it('spawns a shell in the workspace folder when opened and streams I/O', async () => {
    const port = new FakeTerminalAdapter();
    useChromeStore.setState({ terminalVisible: true });

    render(<TerminalDrawer port={port} />);

    expect(screen.getByText('my-notes')).toBeInTheDocument();
    await waitFor(() => expect(port.spawned).toHaveLength(1));
    expect(port.spawned[0].cwd).toBe('/tmp/my-notes');

    const sid = port.spawned[0].sessionId;
    port.emitOutput(sid, 'hello from shell');
    expect(mockWrite).toHaveBeenCalledWith('hello from shell');

    dataCallback?.('git status\r');
    expect(port.written).toEqual([{ sessionId: sid, data: 'git status\r' }]);
  });

  it('closes and kills the session when Close is clicked', async () => {
    const port = new FakeTerminalAdapter();
    useChromeStore.setState({ terminalVisible: true });

    render(<TerminalDrawer port={port} />);
    await waitFor(() => expect(port.spawned).toHaveLength(1));
    const sid = port.spawned[0].sessionId;

    fireEvent.click(screen.getByLabelText('Close terminal'));
    expect(useChromeStore.getState().terminalVisible).toBe(false);
    await waitFor(() => expect(port.killed).toContain(sid));
  });
});
