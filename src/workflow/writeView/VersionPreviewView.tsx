import React, { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import * as Y from 'yjs';
import { invoke } from '../../filesystem/tauriCommands';
import { ArrowLeft, RotateCcw, Plus, Minus, FileText } from 'lucide-react';
import { EditorView, ViewPlugin, Decoration, DecorationSet, GutterMarker, gutter } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { Table } from '@lezer/markdown';
import { languages } from '@codemirror/language-data';
import { syntaxHighlighting } from '@codemirror/language';
import { frontmatterHighlightStyle } from '../../editor/themes/highlightStyle';
import { inlinePreviewPlugin } from '../../editor/extensions/inlinePreview';
import { openEditorContextMenu } from '../../components/EditorContextMenu';
import { showToast } from '../../lib/toast';
import { frontmatterTheme } from '../../editor/themes/themeConfig';
import { diff_match_patch } from 'diff-match-patch';
import { SnapshotMeta } from '../../types';
import { showFileAtCommit } from '../../git/gitCommands';
import { createCheckpoint } from '../../git/gitController';
import { useGitStore } from '../../git/gitStore';
import { showConfirmDialog } from '../../lib/tauriDialog';
import { checkpointBeforeRestore, replaceTextMinimally } from '../../yjs/restoreText';
import { X } from 'lucide-react';

const dmp = new diff_match_patch();

interface DiffLine {
  type: 'equal' | 'delete' | 'insert';
  text: string;
  lineNo: number;
}

interface VersionPreviewViewProps {
  ydoc: Y.Doc;
  versionId: string;
  documentId: string;
  onExit: () => void;
  workspacePath?: string | null;
  filePath?: string | null;
}

function buildLineDiff(latestText: string, pastText: string): DiffLine[] {
  const { chars1, chars2, lineArray } = dmp.diff_linesToChars_(
    pastText.endsWith('\n') ? pastText : `${pastText}\n`,
    latestText.endsWith('\n') ? latestText : `${latestText}\n`,
  );
  const diffs = dmp.diff_main(chars1, chars2, false);
  dmp.diff_charsToLines_(diffs, lineArray);

  const result: DiffLine[] = [];
  let counter = 0;

  for (const [op, chunk] of diffs) {
    const lines = chunk.split('\n');
    // `diff_linesToChars_` appends a trailing newline to each line, so the
    // final element after splitting is empty.
    if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();

    for (const line of lines) {
      if (op === 0) {
        result.push({ type: 'equal', text: line, lineNo: counter++ });
      } else if (op === 1) {
        result.push({ type: 'insert', text: line, lineNo: -1 });
      } else {
        result.push({ type: 'delete', text: line, lineNo: -1 });
      }
    }
  }

  return result;
}

class DiffGutterMarker extends GutterMarker {
  elementClass = '';
  constructor(readonly diffType: 'insert' | 'delete') {
    super();
    this.elementClass = diffType === 'delete' ? 'cm-gutter-diff-delete' : 'cm-gutter-diff-insert';
  }
  toDOM() {
    const el = document.createElement('span');
    el.textContent = this.diffType === 'delete' ? '-' : '+';
    el.style.fontWeight = 'bold';
    el.style.fontSize = '12px';
    el.style.fontFamily = 'monospace';
    el.style.padding = '0 6px';
    el.style.display = 'inline-block';
    el.style.width = '18px';
    el.style.textAlign = 'center';
    el.style.color = this.diffType === 'delete'
      ? 'var(--editor-deleted-strike-color)'
      : 'var(--editor-added-text-color)';
    return el;
  }
}

class SpacerMarker extends GutterMarker {
  toDOM() { const el = document.createElement('span'); el.textContent = ' '; return el; }
}

function diffGutterExtension(diffLines: DiffLine[]) {
  return gutter({
    lineMarker(view, line) {
      const lineNo = view.state.doc.lineAt(line.from).number;
      const dl = diffLines[lineNo - 1];
      if (dl?.type === 'delete') return new DiffGutterMarker('delete');
      if (dl?.type === 'insert') return new DiffGutterMarker('insert');
      return null;
    },
    initialSpacer: () => new SpacerMarker(),
  });
}

function diffDecorationExtension(diffLines: DiffLine[]) {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;

      constructor(view: EditorView) {
        this.decorations = this.buildDecorations(view);
      }

      update(update: any) {
        if (update.docChanged || update.viewportChanged) {
          this.decorations = this.buildDecorations(update.view);
        }
      }

      buildDecorations(view: EditorView) {
        const builder = [];
        const doc = view.state.doc;
        let docLine = 1;

        for (const dl of diffLines) {
          if (docLine > doc.lines) break;
          const line = doc.line(docLine);
          if (line.text !== dl.text) {
            break;
          }
          if (dl.type === 'delete') {
            builder.push(
              Decoration.line({
                class: 'cm-diff-delete-line',
              }).range(line.from)
            );
          } else if (dl.type === 'insert') {
            builder.push(
              Decoration.line({
                class: 'cm-diff-insert-line',
              }).range(line.from)
            );
          }
          docLine++;
        }
        return Decoration.set(builder);
      }
    },
    {
      decorations: (v) => v.decorations,
    }
  );
}

export function VersionPreviewView({ ydoc, versionId, documentId, onExit, workspacePath, filePath }: VersionPreviewViewProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<EditorView | null>(null);
  const [pastText, setPastText] = useState<string>('');
  const [latestText, setLatestText] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [versionTime, setVersionTime] = useState<string>('');
  const [restoredId, setRestoredId] = useState<string | null>(null);
  const [versionLabel, setVersionLabel] = useState<string>('');
  const [versionWordCount, setVersionWordCount] = useState<number | null>(null);

  const [isGitVersion, setIsGitVersion] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    const loadVersion = async () => {
      try {
        setIsLoading(true);
        const liveText = ydoc.getText('markdown').toString();
        setLatestText(liveText);

        let snapMeta = null;
        let pText = '';
        const gitEntry = filePath ? useGitStore.getState().fileHistory[filePath] : undefined;
        const checkpoint = gitEntry?.checkpoints.find((c) => c.hash === versionId);
        const isKnownGitVersion =
          versionId === 'HEAD' ||
          !!checkpoint ||
          !!gitEntry?.commits.some((c) => c.hash === versionId);

        if (!isKnownGitVersion) {
          try {
            const snapshots: SnapshotMeta[] = await invoke('get_snapshots', { documentId });
            snapMeta = snapshots.find((s: SnapshotMeta) => s.id === versionId);
            if (snapMeta) {
              const data: number[] = await invoke('get_snapshot_data', { id: versionId });
              const tempDoc = new Y.Doc();
              Y.applyUpdate(tempDoc, new Uint8Array(data));
              pText = tempDoc.getText('markdown').toString();
              if (active) {
                setIsGitVersion(false);
                const idx = snapshots.indexOf(snapMeta);
                setVersionLabel(snapMeta.label || t('history.versionNumber', { number: snapshots.length - idx }));
                setVersionTime(new Date(snapMeta.created_at).toLocaleString());
                setVersionWordCount(snapMeta.word_count ?? null);
              }
            }
          } catch {}
        }

        if (!snapMeta && workspacePath && filePath) {
          const gitText = await showFileAtCommit(workspacePath, versionId, filePath);
          pText = gitText;
          if (active) {
            setIsGitVersion(true);
            if (versionId === 'HEAD') {
              setVersionLabel(t('history.uncommittedChanges'));
              setVersionTime(t('versionPreview.vsLatestCommit'));
            } else if (checkpoint) {
              setVersionLabel(checkpoint.message || t('versionPreview.checkpointPrefix', { hash: versionId.substring(0, 7) }));
              setVersionTime(t('versionPreview.gitCheckpoint'));
            } else {
              setVersionLabel(t('versionPreview.commitPrefix', { hash: versionId.substring(0, 7) }));
              setVersionTime(t('versionPreview.gitCommit'));
            }
            setVersionWordCount(gitText.trim() ? gitText.trim().split(/\s+/).length : 0);
          }
        }

        if (active) setPastText(pText);
      } catch (e) {
        console.error('Failed to load past version content:', e);
      } finally {
        if (active) setIsLoading(false);
      }
    };

    loadVersion();
    return () => { active = false; };
  }, [ydoc, versionId, documentId, workspacePath, filePath]);

  const diffLines = useMemo(() => buildLineDiff(latestText, pastText), [latestText, pastText]);
  const displayText = useMemo(() => diffLines.map(d => d.text).join('\n'), [diffLines]);

  const handleRevertLine = useCallback((diffLineIdx: number) => {
    const dl = diffLines[diffLineIdx];
    if (!dl) return;

    const ytext = ydoc.getText('markdown');
    const currentText = ytext.toString();
    const latestLines = currentText.split('\n');

    // Calculate start/end offsets for each line in latestText
    const lineOffsets: { start: number; end: number }[] = [];
    let currentOffset = 0;
    for (let i = 0; i < latestLines.length; i++) {
      const len = latestLines[i].length;
      lineOffsets.push({ start: currentOffset, end: currentOffset + len });
      currentOffset += len + 1; // +1 for newline
    }

    // Map diffLines index to the line index of latestLines
    let latestLineIdx = 0;
    let targetLatestLineIdx: number | null = null;
    let targetInsertAtLatestLineIdx: number | null = null;

    for (let i = 0; i < diffLines.length; i++) {
      const cur = diffLines[i];
      if (i === diffLineIdx) {
        if (cur.type === 'equal') return; // nothing to revert
        if (cur.type === 'insert') {
          targetLatestLineIdx = latestLineIdx;
        } else {
          targetInsertAtLatestLineIdx = latestLineIdx;
        }
        break;
      }
      if (cur.type === 'equal' || cur.type === 'insert') {
        latestLineIdx++;
      }
    }

    if (targetLatestLineIdx !== null) {
      // Revert an addition -> delete it from current document
      const offset = lineOffsets[targetLatestLineIdx];
      if (offset) {
        ydoc.transact(() => {
          let start = offset.start;
          let len = offset.end - offset.start;
          if (targetLatestLineIdx! < lineOffsets.length - 1) {
            len += 1; // delete trailing newline
          } else if (targetLatestLineIdx! > 0) {
            start -= 1; // delete leading newline
            len += 1;
          }
          ytext.delete(start, len);
        });
      }
    } else if (targetInsertAtLatestLineIdx !== null) {
      // Revert a deletion -> insert it into current document
      ydoc.transact(() => {
        if (targetInsertAtLatestLineIdx! < lineOffsets.length) {
          const offset = lineOffsets[targetInsertAtLatestLineIdx!];
          ytext.insert(offset.start, `${dl.text}\n`);
        } else {
          if (currentText.length > 0 && !currentText.endsWith('\n')) {
            ytext.insert(ytext.length, `\n${dl.text}`);
          } else {
            ytext.insert(ytext.length, dl.text);
          }
        }
      });
    }

    setRestoredId(`line-${diffLineIdx}`);
    setTimeout(() => setRestoredId(null), 2000);
  }, [ydoc, diffLines]);

  const [activeWidget, setActiveWidget] = useState<{ x: number; y: number; lineIndex: number } | null>(null);

  useEffect(() => {
    if (isLoading || !containerRef.current) return;
    if (editorRef.current) editorRef.current.destroy();

    const clickHandler = EditorView.domEventHandlers({
      click(event, view) {
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
        if (pos === null) return;
        const line = view.state.doc.lineAt(pos);
        const dlIdx = line.number - 1;
        const dl = diffLines[dlIdx];
        if (dl && (dl.type === 'delete' || dl.type === 'insert')) {
          setActiveWidget({
            x: event.clientX,
            y: event.clientY,
            lineIndex: dlIdx,
          });
        } else {
          setActiveWidget(null);
        }
      }
    });

    const customDiffTheme = EditorView.theme({
      ".cm-diff-delete-line": {
        backgroundColor: 'var(--editor-deleted-bg-color)',
        cursor: 'pointer !important'
      },
      ".cm-diff-insert-line": {
        backgroundColor: 'var(--editor-added-bg-color)',
        cursor: 'pointer !important'
      },
      ".cm-gutter-diff-delete": {
        cursor: 'pointer'
      },
      ".cm-gutter-diff-insert": {
        cursor: 'pointer'
      }
    });

    const state = EditorState.create({
      doc: displayText,
      extensions: [
        EditorView.lineWrapping,
        markdown({
          base: markdownLanguage,
          codeLanguages: languages,
          extensions: [Table]
        }),
        syntaxHighlighting(frontmatterHighlightStyle),
        inlinePreviewPlugin,
        frontmatterTheme,
        diffDecorationExtension(diffLines),
        diffGutterExtension(diffLines),
        clickHandler,
        customDiffTheme,
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
      ],
    });

    const view = new EditorView({ state, parent: containerRef.current });
    editorRef.current = view;

    return () => { view.destroy(); };
  }, [isLoading, displayText, diffLines, handleRevertLine]);

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center w-full h-full py-20 font-sans"
        style={{ color: 'var(--editor-text-color)' }}
      >
        <div className="w-8 h-8 border-2 rounded-full animate-spin mb-4"
          style={{
            borderColor: 'var(--editor-secondary-bg)',
            borderTopColor: 'var(--editor-caret-color)',
          }}
        />
        <span>{t('versionPreview.loadingDiff')}</span>
      </div>
    );
  }

  const currentWordCount = latestText.trim() ? latestText.trim().split(/\s+/).length : 0;
  const wordCountDelta = (versionWordCount != null && currentWordCount > 0)
    ? versionWordCount - currentWordCount
    : null;

  const handleFullRestore = async () => {
    const confirmed = await showConfirmDialog(t('versionPreview.restoreConfirmTitle'), t('versionPreview.restoreConfirmMessage'));
    if (!confirmed) return;
    if (isGitVersion && filePath) {
      const saved = await createCheckpoint(filePath, `Before restoring ${versionId.slice(0, 7)}`);
      if (!saved) {
        const proceed = await showConfirmDialog(
          t('history.dialogs.restoreWithoutCheckpointTitle'),
          t('history.dialogs.restoreWithoutCheckpointMessage'),
        );
        if (!proceed) return;
      }
    } else if (!(await checkpointBeforeRestore(ydoc, documentId, 'Before restoring a previous version'))) {
      return;
    }
    ydoc.transact(() => {
      replaceTextMinimally(ydoc.getText('markdown'), pastText);
    });
    onExit();
  };

  return (
    <div className="relative">
      {/* VS Code-style header bar */}
      <div
        className="flex items-center justify-between px-4 py-2 text-sm border-b select-none sticky top-0 z-10"
        style={{
          backgroundColor: 'var(--editor-secondary-bg)',
          borderColor: 'var(--editor-fenced-code-border)',
          color: 'var(--editor-text-color)',
        }}
      >
        <div className="flex items-center gap-3">
          <button
            onClick={onExit}
            className="flex items-center gap-1 cursor-pointer hover:opacity-70 transition-opacity"
            style={{ color: 'var(--editor-text-color)' }}
            title={t('versionPreview.exitDiffView')}
          >
            <ArrowLeft className="w-4 h-4" />
            <span className="text-xs font-medium">{t('common.back')}</span>
          </button>
          <div className="flex items-center gap-1.5 text-xs opacity-70">
            <FileText className="w-3.5 h-3.5" />
            <span className="truncate max-w-[120px]">{versionLabel}</span>
          </div>
        </div>
        <div className="flex items-center gap-3 text-xs">
          {versionWordCount != null && (
            <span className="opacity-60 flex items-center gap-1">
              {t('versionPreview.wordsCount', { count: versionWordCount })}
              {wordCountDelta !== null && wordCountDelta !== 0 && (
                <span style={{
                  color: wordCountDelta > 0
                    ? 'var(--editor-added-text-color)'
                    : 'var(--editor-deleted-strike-color)',
                  fontWeight: 600,
                }}>
                  ({wordCountDelta > 0 ? '+' : ''}{wordCountDelta.toLocaleString()})
                </span>
              )}
            </span>
          )}
          <span className="opacity-60">{versionTime}</span>
          <span className="flex items-center gap-1" style={{ color: 'var(--editor-deleted-strike-color)' }}>
            <Minus className="w-3 h-3" /> {diffLines.filter(d => d.type === 'delete').length}
          </span>
          <span className="flex items-center gap-1" style={{ color: 'var(--editor-added-text-color)' }}>
            <Plus className="w-3 h-3" /> {diffLines.filter(d => d.type === 'insert').length}
          </span>
          <button
            onClick={handleFullRestore}
            className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium transition-opacity hover:opacity-80 cursor-pointer"
            style={{
              backgroundColor: 'var(--ds-primary)',
              color: 'var(--ds-primary-contrast)',
            }}
            title={t('versionPreview.restoreVersionTooltip')}
          >
            <RotateCcw className="w-3 h-3" />
            {t('versionPreview.restoreVersion')}
          </button>
        </div>
      </div>

      {/* Diff view content */}
      <div
        className="max-w-4xl mx-auto py-4 px-2"
        onContextMenu={(e) => {
          const view = editorRef.current;
          if (!view) return;
          void openEditorContextMenu(view, e, {
            hideFormatting: true,
            onBeforeOpen: () => setActiveWidget(null),
            extraTopEntries: (hit) => {
              const line = view.state.doc.lineAt(hit.pos);
              const dlIdx = line.number - 1;
              const dl = diffLines[dlIdx];
              const diffItems =
                dl && (dl.type === 'delete' || dl.type === 'insert')
                  ? [
                      {
                        id: 'cm_diff_revert_line',
                        label: dl.type === 'delete' ? t('versionPreview.restoreDeletedLine') : t('versionPreview.revertAddedLine'),
                        onSelect: () => handleRevertLine(dlIdx),
                      },
                      {
                        id: 'cm_diff_copy_line',
                        label: t('versionPreview.copyLine'),
                        onSelect: () => {
                          void navigator.clipboard
                            .writeText(dl.text)
                            .catch(() => showToast(t('versionPreview.couldNotCopyLine')));
                        },
                      },
                    ]
                  : [];
              return [
                ...diffItems,
                {
                  id: 'cm_diff_restore_full',
                  label: t('versionPreview.restoreFullVersion'),
                  onSelect: () => void handleFullRestore(),
                },
                {
                  id: 'cm_diff_exit',
                  label: t('versionPreview.exitVersionPreview'),
                  onSelect: () => onExit(),
                },
              ];
            },
          });
        }}
      >
        <div ref={containerRef} className="w-full min-h-[300px]"
          style={{
            fontFamily: 'var(--editor-font-family)',
            fontSize: 'var(--editor-font-size)',
            lineHeight: 'var(--editor-line-height)',
          }}
        />

        {/* Hint about clickable reverts */}
        <div className="text-[10px] text-right mt-2 opacity-50"
          style={{ color: 'var(--editor-deleted-text-color)' }}
        >
          {t('versionPreview.clickHint')}
        </div>

        {/* Inline restored flash */}
        {restoredId && (
          <div
            className="flex items-center gap-2 px-3 py-1.5 rounded text-xs font-medium animate-in fade-in slide-in-from-bottom-2 duration-200 mt-2"
            style={{
              backgroundColor: 'var(--editor-added-bg-color)',
              color: 'var(--editor-added-text-color)',
            }}
          >
            <RotateCcw className="w-3 h-3" />
            {t('versionPreview.revertedLineChange')}
          </div>
        )}
      </div>

      {/* Floating Widget at Click Cursor Position */}
      {activeWidget && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setActiveWidget(null)} />
          <div
            className="fixed z-50 flex items-center gap-1.5 p-1 rounded-lg shadow-xl text-xs font-sans"
            style={{
              top: `${activeWidget.y + 10}px`,
              left: `${Math.min(activeWidget.x, window.innerWidth - 180)}px`,
              background: 'var(--ds-surface)',
              border: '1px solid var(--ds-border)',
              boxShadow: 'var(--ds-shadow-raised)',
            }}
          >
            <button
              onClick={() => {
                handleRevertLine(activeWidget.lineIndex);
                setActiveWidget(null);
              }}
              className="px-2.5 py-1 rounded font-medium cursor-pointer"
              style={{
                background: 'var(--ds-primary)',
                color: 'var(--ds-primary-contrast)',
              }}
            >
              {t('versionPreview.revert')}
            </button>
            <button
              onClick={async () => {
                const text = diffLines[activeWidget.lineIndex]?.text || '';
                await navigator.clipboard.writeText(text);
                setActiveWidget(null);
              }}
              className="px-2.5 py-1 rounded font-medium cursor-pointer"
              style={{
                background: 'var(--ds-surface-warm)',
                color: 'var(--ds-fg)',
                border: '1px solid var(--ds-border)',
              }}
            >
              {t('common.copy')}
            </button>
            <button
              onClick={() => setActiveWidget(null)}
              className="p-1 rounded cursor-pointer"
              style={{ color: 'var(--ds-fg-meta)' }}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </>
      )}
    </div>
  );
}
