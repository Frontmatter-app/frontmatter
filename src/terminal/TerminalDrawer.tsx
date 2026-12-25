import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Terminal as XTerm, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import '@xterm/xterm/css/xterm.css';
import { RotateCw, Trash2, X, Terminal as TerminalIcon } from 'lucide-react';
import { useChromeStore } from '../layout/chromeStore';
import { useWorkspace } from '../workspace/WorkspaceProvider';
import { useSettingsStore } from '../settings/settingsStore';
import type { TerminalPort } from './ports';
import { tauriTerminalAdapter } from './tauriTerminalAdapter';

function readCssVar(name: string, fallback: string): string {
  if (typeof window === 'undefined') return fallback;
  const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return val || fallback;
}

function buildXtermTheme(): ITheme {
  const bg = readCssVar('--editor-bg-color', '#1e1e1e');
  const fg = readCssVar('--editor-text-color', '#d4d4d4');
  const cursor = readCssVar('--editor-caret-color', fg);
  const selection = readCssVar('--editor-selection-bg', 'rgba(128, 128, 128, 0.3)');
  return {
    background: bg,
    foreground: fg,
    cursor,
    cursorAccent: bg,
    selectionBackground: selection,
  };
}

interface TerminalDrawerProps {
  port?: TerminalPort;
}

export function TerminalDrawer({ port = tauriTerminalAdapter }: TerminalDrawerProps) {
  const terminalVisible = useChromeStore((s) => s.terminalVisible);
  const terminalHeight = useChromeStore((s) => s.terminalHeight);
  const setTerminalVisible = useChromeStore((s) => s.setTerminalVisible);
  const setTerminalHeight = useChromeStore((s) => s.setTerminalHeight);
  const { workspacePath } = useWorkspace();
  const themeType = useSettingsStore((s) => s.settings.themeType);
  const customColors = useSettingsStore((s) => s.settings.customColors);

  const containerRef = useRef<HTMLDivElement>(null);
  const xtermRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const unlistenRef = useRef<Array<() => void>>([]);
  const [exited, setExited] = useState(false);
  const [spawnNonce, setSpawnNonce] = useState(0);

  const cleanupSession = useCallback(async () => {
    const listeners = unlistenRef.current;
    unlistenRef.current = [];
    for (const unlisten of listeners) {
      unlisten();
    }
    const sid = sessionIdRef.current;
    sessionIdRef.current = null;
    if (sid) {
      await port.kill(sid).catch(() => {});
    }
  }, [port]);

  const startSession = useCallback(async () => {
    const term = xtermRef.current;
    const fit = fitRef.current;
    if (!term || !fit || !workspacePath) return;

    await cleanupSession();
    setExited(false);

    try {
      fit.fit();
    } catch {
      // Container may not be laid out yet
    }
    const cols = Math.max(2, term.cols || 80);
    const rows = Math.max(2, term.rows || 24);

    try {
      const sid = await port.spawn({ cwd: workspacePath, cols, rows });
      sessionIdRef.current = sid;

      const unOut = await port.onOutput(sid, (data) => {
        term.write(data);
      });
      const unExit = await port.onExit(sid, () => {
        if (sessionIdRef.current === sid) {
          sessionIdRef.current = null;
          setExited(true);
          term.writeln('\r\n\x1b[2m[Process exited — press Enter to restart]\x1b[0m');
        }
      });
      unlistenRef.current = [unOut, unExit];
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      term.writeln(`\r\n\x1b[31mFailed to start terminal: ${msg}\x1b[0m`);
      setExited(true);
    }
  }, [workspacePath, port, cleanupSession]);

  // Initialize xterm once the drawer is first opened
  useEffect(() => {
    if (!terminalVisible || !containerRef.current || xtermRef.current) return;

    const term = new XTerm({
      cursorBlink: true,
      fontSize: 13,
      lineHeight: 1.35,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      theme: buildXtermTheme(),
      scrollback: 5000,
    });
    const fit = new FitAddon();
    const webLinks = new WebLinksAddon();
    term.loadAddon(fit);
    term.loadAddon(webLinks);
    term.open(containerRef.current);

    xtermRef.current = term;
    fitRef.current = fit;

    const dataDisp = term.onData((data) => {
      const sid = sessionIdRef.current;
      if (sid) {
        void port.write(sid, data).catch(() => {});
      } else if (data === '\r' || data === '\n') {
        setSpawnNonce((n) => n + 1);
      }
    });

    const resizeDisp = term.onResize(({ cols, rows }) => {
      const sid = sessionIdRef.current;
      if (sid) {
        void port.resize(sid, cols, rows).catch(() => {});
      }
    });

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        try {
          fit.fit();
        } catch {
          // ignore fit errors when hidden
        }
      });
      observer.observe(containerRef.current);
    }

    return () => {
      observer?.disconnect();
      dataDisp.dispose();
      resizeDisp.dispose();
      void cleanupSession();
      term.dispose();
      xtermRef.current = null;
      fitRef.current = null;
    };
  }, [terminalVisible, port, cleanupSession]);

  // Spawn or respawn when workspace changes, drawer opens, or user restarts
  useEffect(() => {
    if (!terminalVisible || !workspacePath || !xtermRef.current) return;
    void startSession();
  }, [terminalVisible, workspacePath, spawnNonce, startSession]);

  // Refit and focus when toggled visible
  useEffect(() => {
    if (!terminalVisible) return;
    const id = window.setTimeout(() => {
      try {
        fitRef.current?.fit();
      } catch {
        // ignore
      }
      xtermRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(id);
  }, [terminalVisible, terminalHeight]);

  // Sync xterm theme with app theme changes
  useEffect(() => {
    if (!xtermRef.current) return;
    const id = window.setTimeout(() => {
      if (xtermRef.current) {
        xtermRef.current.options.theme = buildXtermTheme();
      }
    }, 20);
    return () => window.clearTimeout(id);
  }, [themeType, customColors]);

  const handleResizeStart = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      const startY = e.clientY;
      const startHeight = terminalHeight;

      const onMove = (moveEvent: MouseEvent) => {
        const delta = startY - moveEvent.clientY;
        setTerminalHeight(startHeight + delta);
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [terminalHeight, setTerminalHeight],
  );

  if (!terminalVisible) return null;

  const folderName = workspacePath ? workspacePath.split(/[/\\]/).filter(Boolean).pop() ?? workspacePath : 'Terminal';

  return (
    <section
      aria-label="Terminal"
      className="flex flex-col flex-shrink-0 border-t theme-border-soft bg-[var(--editor-bg-color)]"
      style={{ height: `${terminalHeight}px` }}
    >
      {/* Drag handle */}
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize terminal"
        onMouseDown={handleResizeStart}
        className="h-1 cursor-ns-resize hover:bg-[var(--ds-accent)]/40 transition-colors flex-shrink-0"
      />

      {/* Minimal header */}
      <div className="h-8 px-3 flex items-center justify-between border-b theme-border-soft bg-[var(--editor-secondary-bg)] select-none flex-shrink-0">
        <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--ds-fg-secondary)] min-w-0">
          <TerminalIcon className="w-3.5 h-3.5 flex-shrink-0" />
          <span className="truncate">{folderName}</span>
          {exited && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--ds-tint)] text-[var(--ds-fg-meta)]">
              exited
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => xtermRef.current?.clear()}
            className="w-6 h-6 rounded flex items-center justify-center text-[var(--ds-fg-secondary)] hover:text-[var(--ds-fg)] hover:bg-[var(--ds-tint)] transition cursor-pointer"
            title="Clear terminal"
            aria-label="Clear terminal"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              xtermRef.current?.clear();
              setSpawnNonce((n) => n + 1);
            }}
            className="w-6 h-6 rounded flex items-center justify-center text-[var(--ds-fg-secondary)] hover:text-[var(--ds-fg)] hover:bg-[var(--ds-tint)] transition cursor-pointer"
            title="Restart shell"
            aria-label="Restart shell"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setTerminalVisible(false)}
            className="w-6 h-6 rounded flex items-center justify-center text-[var(--ds-fg-secondary)] hover:text-[var(--ds-fg)] hover:bg-[var(--ds-tint)] transition cursor-pointer"
            title="Close terminal"
            aria-label="Close terminal"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* xterm viewport */}
      <div
        ref={containerRef}
        className="flex-1 min-h-0 overflow-hidden px-2 py-1.5"
        onClick={() => xtermRef.current?.focus()}
      />
    </section>
  );
}
