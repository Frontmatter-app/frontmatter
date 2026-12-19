import React, { useEffect, useState } from 'react';
import { useWorkspace } from '../workspace/WorkspaceProvider';
import { registry } from '../yjs/DocumentRegistry';
import * as Y from 'yjs';
import { DraftView } from '../workflow/draftView/DraftView';
import { WriteView } from '../workflow/writeView/WriteView';
import { ReviseView } from '../workflow/reviseView/ReviseView';
import { VersionPreviewView } from '../workflow/writeView/VersionPreviewView';
import { ArrowUp } from 'lucide-react';
import { cn } from '../lib/utils';
import { Stage } from '../types';
import { useProseScanStore } from '../review/proseScanStore';
import type { GrammarLint } from '../review/grammarIssues';
import { useSettingsStore } from '../settings/settingsStore';
import { invoke } from '@tauri-apps/api/core';
import { useChromeStore } from './chromeStore';
import { EditorSkeleton } from '../design/SkeletonLoader';
import { EmptyDocumentState } from './EmptyDocumentState';

export function CenterColumn({ className, style }: { className?: string; style?: React.CSSProperties }) {
  const {
    openTabs, currentDocumentId, activeVersionId, setActiveVersionId,
    documents, workspacePath, openDocument, createDocument,
  } = useWorkspace();
  const [ydoc, setYdoc] = useState<Y.Doc | null>(null);
  const [stage, setStage] = useState<Stage>('write');
  const [title, setTitle] = useState("Untitled Document");
  const [focusMode, setFocusMode] = useState(false);
  const [showBackToTop, setShowBackToTop] = useState(false);

  // The View menu asks for a stage; the document owns the authoritative value,
  // so apply the request to the Yjs meta map and clear it.
  const requestedStage = useChromeStore((state) => state.requestedStage);
  useEffect(() => {
    if (!requestedStage || !ydoc) return;
    ydoc.getMap('meta').set('stage', requestedStage);
    useChromeStore.getState().clearRequestedStage();
  }, [requestedStage, ydoc]);

  useEffect(() => {
    if (!currentDocumentId) {
      setYdoc(null);
      return;
    }
    let active = true;
    let metaObserver: (() => void) | null = null;
    let acquiredDoc: Y.Doc | null = null;

    registry.acquire(currentDocumentId).then(doc => {
      if (active) {
        acquiredDoc = doc;
        setYdoc(doc);
        const metaStage = (doc.getMap('meta').get('stage') as Stage) || 'write';
        setStage(metaStage);

        const updateTitle = () => {
          const t = doc.getMap('meta').get('title') as string;
          setTitle(t || "Untitled Document");
        };

        updateTitle();

        metaObserver = () => {
          const s = doc.getMap('meta').get('stage') as Stage;
          if (s) setStage(s);
          const t = doc.getMap('meta').get('title') as string;
          if (t !== undefined) setTitle(t || "Untitled Document");
        };
        doc.getMap('meta').observe(metaObserver);
      }
    });

    return () => {
      active = false;
      if (acquiredDoc && metaObserver) {
        acquiredDoc.getMap('meta').unobserve(metaObserver);
      }
      registry.release(currentDocumentId);
    };
  }, [currentDocumentId]);

  const showProseLint = useSettingsStore(state => state.settings.showProseLint);
  const grammarCheck = useSettingsStore(state => state.settings.grammarCheck);

  useEffect(() => {
    if (!ydoc || !currentDocumentId) return;

    // Resolved per call rather than captured here: a store module replaced
    // under hot reload leaves captured actions writing into a copy nothing
    // reads any more, which looks exactly like a checker that found nothing.
    const scan = () => useProseScanStore.getState();

    // Readability and inclusive language are computed in the renderer and need
    // no scan at all. Only grammar crosses the IPC boundary, and only in
    // Revise, which is the one stage that draws any of this.
    if (!showProseLint || !grammarCheck || stage !== 'revise') {
      scan().clear();
      return;
    }

    const ytextMd = ydoc.getText('markdown');

    let timer: ReturnType<typeof setTimeout> | null = null;
    let active = true;
    let scanInProgress = false;
    let pendingScan = false;
    let latestText = '';
    let lastScannedText: string | null = null;

    const runScan = async () => {
      if (scanInProgress) {
        pendingScan = true;
        return;
      }
      // Checking text already checked asks for work to be told nothing
      // changed. Selection moves reach the observer as document events, so
      // this is not a rare case.
      if (latestText === lastScannedText) return;

      scanInProgress = true;
      pendingScan = false;
      const textToScan = latestText;

      try {
        const lints = await invoke<GrammarLint[]>('check_grammar', { text: textToScan });
        if (active) {
          lastScannedText = textToScan;
          // Stored with the text it was a check of. Results that the writer has
          // typed past are no longer thrown away here — they are still the best
          // answer available for the parts of the document nobody has touched,
          // and the analysis moves what it can and drops the rest.
          scan().setGrammarScan(textToScan, lints);
        }
      } catch (e) {
        console.error('Grammar check failed:', e);
        // Surfaced rather than swallowed. The commonest cause is an app binary
        // built before `check_grammar` existed, and from the outside that is
        // indistinguishable from prose with nothing wrong in it.
        if (active) scan().setGrammarError(e instanceof Error ? e.message : String(e));
      } finally {
        scanInProgress = false;
        if (active && pendingScan) runScan();
      }
    };

    const scheduleScan = () => {
      if (timer) clearTimeout(timer);

      // Never trimmed, and never the draft.
      //
      // `.trim()` removed leading blank lines from the text the checker saw but
      // not from the document the results were drawn on, so a file that began
      // with a blank line had every highlight one line out. The `|| draft`
      // fallback was worse: with an empty markdown body it returned results for
      // a completely different piece of text, positioned against this one.
      const text = ytextMd.toString();

      if (!text.trim()) {
        latestText = '';
        lastScannedText = null;
        scan().clear();
        return;
      }

      latestText = text;
      timer = setTimeout(runScan, 800);
    };

    scheduleScan();
    ytextMd.observe(scheduleScan);

    return () => {
      active = false;
      if (timer) clearTimeout(timer);
      ytextMd.unobserve(scheduleScan);
      // The store outlives this effect, and the next document's first results
      // are a debounce plus a round trip away. Without this, switching tabs
      // left the previous document's grammar results sitting in the store for
      // the editor to draw on a document they had nothing to do with.
      scan().clear();
    };
  }, [ydoc, currentDocumentId, showProseLint, grammarCheck, stage]);

  useEffect(() => {
    if (!ydoc) {
      setFocusMode(false);
      return;
    }
    const checkFocus = () => {
      setFocusMode(Boolean(ydoc.getMap('meta').get('focus_mode')));
    };
    checkFocus();
    ydoc.getMap('meta').observe(checkFocus);
    return () => ydoc.getMap('meta').unobserve(checkFocus);
  }, [ydoc]);

  useEffect(() => {
    const handleToggle = () => {
      if (!ydoc) return;
      const current = Boolean(ydoc.getMap('meta').get('focus_mode'));
      ydoc.getMap('meta').set('focus_mode', !current);
    };
    window.addEventListener('toggle-focus-mode', handleToggle);
    return () => window.removeEventListener('toggle-focus-mode', handleToggle);
  }, [ydoc]);

  const openMostRecent = () => {
    if (documents.length === 0) return;
    const sorted = [...documents].sort((a, b) => {
      const tA = new Date(a.updated_at || a.created_at || 0).getTime();
      const tB = new Date(b.updated_at || b.created_at || 0).getTime();
      return tB - tA;
    });
    openDocument(sorted[0].id);
  };

  if (openTabs.length === 0 || !currentDocumentId) {
    return (
      <div className={cn("flex flex-col items-center justify-center w-full h-full", className)} style={style}>
        <EmptyDocumentState
          hasDocuments={documents.length > 0}
          onCreate={() => { void createDocument(); }}
          onOpenRecent={openMostRecent}
        />
      </div>
    );
  }

  if (!ydoc) {
    return (
      <div className={cn("flex flex-col items-center justify-center w-full h-full", className)} style={style}>
        <EditorSkeleton style={{ width: '100%', height: '100%' }} />
      </div>
    );
  }

  const scrollToTop = () => {
    const el = document.getElementById('center-column-main');
    if (el) el.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div
      className={cn("relative flex flex-col min-w-0 w-full h-full ", className)}
      style={{
        ...style,
        overflow: 'hidden',
      }}
    >
      <div className="flex-1 flex flex-col px-[2px] min-w-0 w-full overflow-hidden">

        <main
          id="center-column-main"
          className="flex-1 overflow-y-auto pb-32 h-full"
          onScroll={(event) => setShowBackToTop(event.currentTarget.scrollTop > 240)}
        >
          {activeVersionId ? (
            <VersionPreviewView
              ydoc={ydoc}
              versionId={activeVersionId}
              documentId={currentDocumentId}
              onExit={() => setActiveVersionId(null)}
              workspacePath={workspacePath}
              filePath={documents.find(d => d.id === currentDocumentId)?.file_path}
            />
          ) : stage === 'draft' ? (
            <DraftView ydoc={ydoc} title={title} />
          ) : stage === 'write' ? (
            <WriteView ydoc={ydoc} documentId={currentDocumentId} />
          ) : stage === 'revise' ? (
            <ReviseView ydoc={ydoc} documentId={currentDocumentId} />
          ) : null}
        </main>

        {showBackToTop && (
          <button
            onClick={scrollToTop}
            title="Back to top"
            className="absolute bottom-6 right-6 w-8 h-8 rounded-full flex items-center justify-center cursor-pointer z-10 border border-[var(--ds-border,var(--editor-fenced-code-border))] bg-[var(--editor-bg-color)] text-[var(--editor-text-color)] opacity-70 hover:opacity-100"
          >
            <ArrowUp style={{ width: '14px', height: '14px' }} />
          </button>
        )}

        {focusMode && (
          <button
            type="button"
            className="ds-focus-exit-pill"
            onClick={() => {
              if (ydoc) ydoc.getMap('meta').set('focus_mode', false);
            }}
            title="Exit focus mode (Esc or ⌘⇧F)"
          >
            <span style={{ width: 6, height: 6, borderRadius: '50%', backgroundColor: 'var(--ds-success, #4a6b3a)' }} />
            <span>Focus Mode</span>
            <span style={{ opacity: 0.6, fontSize: '10px', marginLeft: 4 }}>Esc</span>
          </button>
        )}
      </div>
    </div>
  );
}
