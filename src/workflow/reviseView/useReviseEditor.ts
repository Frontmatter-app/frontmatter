import React, { useCallback, useEffect, useRef, useState } from "react";
import * as Y from "yjs";
import { createEditor, EditorHandle } from "../../editor/createEditor";
import { AnnotationManager } from "../../yjs/annotations";
import { SuggestionManager } from "../../yjs/suggestions";
import { AnchorIndex } from "../../yjs/anchorIndex";
import { useWorkspace } from "../../workspace/WorkspaceProvider";
import { useWorkspacePermissions } from "../../permissions/useRepoPermissions";
import { EditorView } from "@codemirror/view";
import { EditorState, Compartment } from "@codemirror/state";
import { useSettingsStore } from "../../settings/settingsStore";
import { useProseScanStore } from "../../review/proseScanStore";
import { useDocumentAssets } from "../../images/useDocumentAssets";
import { getContextFromYdoc } from "../../images/imageContext";
import { imageInteractionFacet } from "../../editor/extensions/inlinePreview/interactions";
import { linkCommand } from "../../editor/formatting/commands";
import { formattingKeymap } from "../../editor/formatting/keymap";
import { imageDropExtension } from "../../editor/extensions/imageDrop";
import type { ImageContext } from "../../images/imageTypes";
import { osSpellAvailable, wordAt } from "../../review/osSpell";
import {
  getLintIssues,
  getVisibleLintIssues,
  proseLintExtension,
  revealLintIssue,
  setLintFilterEffect,
} from "../../editor/extensions/proseLintExtension";
import { autoCorrectExtension } from "../../editor/extensions/autoCorrectExtension";
import type { AutoCorrectOptions } from "../../editor/extensions/autoCorrect";
import { suggestionsExtension, setSuggestionsEffect } from "../../editor/extensions/suggestionsExtension";
import { analyzeDocument } from "../../review/lintPipeline";
import {
  useLintSelection,
} from "../../review/lintSelectionStore";
import { addUnique, EMPTY_IGNORE_STATE, type LintIgnoreState, type LintIssue } from "../../review/lintTypes";
import { buildReviewIssues } from "../../review/reviewTiers";
import { noteDismissed } from "../../review/learning";
import { useWriterProfileStore } from "../../review/writerProfile";
import { toAbsolute } from "../../yjs/relativePositions";
import { getActiveHeading } from "./headingUtils";
import { guardRepoPermission } from "../../permissions/permissionGuards";
import {
  useAwareness,
  useEditorAppearance,
  useEditorNavigation,
  useFocusModeAttribute,
  setEditorReadOnly as setEditorReadOnlyOn,
} from "../../editor/useEditorShell";
import { Transaction } from "@codemirror/state";
import { v4 as uuid } from "uuid";
import { refreshInlinePreviewEffect } from "../../editor/extensions/inlinePreview/settingsRefresh";
import { setFocusModeEffect } from "../../editor/extensions/focusMode";
import { useAuthorId } from "../../lib/useAuthorId";
import { showToast } from "../../lib/toast";

/**
 * Applies an edit the way a keystroke would.
 *
 * Two things a bare `view.dispatch({ changes })` skips, both of which the
 * context menu was skipping:
 *
 *  - `EditorState.readOnly` only stops user input, not programmatic dispatch,
 *    so Cut and Delete still mutated a document the banner called read-only.
 *  - Suggest mode keys off `Transaction.userEvent`. Without it, an edit made
 *    from the menu bypassed tracked changes and altered the text outright.
 */
function dispatchEdit(
  view: EditorView,
  spec: { changes: { from: number; to: number; insert: string }; selection?: { anchor: number } },
  userEvent: string,
): boolean {
  if (view.state.readOnly) return false;
  view.dispatch({ ...spec, annotations: Transaction.userEvent.of(userEvent) });
  return true;
}

const readStr = (v: unknown): string[] => Array.isArray(v) ? v.filter((i): i is string => typeof i === "string") : [];
const readIgnore = (doc: Y.Doc): LintIgnoreState => { const m = doc.getMap("meta"); return { ignoredItemIds: readStr(m.get("ignored_lint_item_ids")), ignoredRules: readStr(m.get("ignored_lint_rules")), resolvedItemIds: readStr(m.get("resolved_lint_item_ids")) }; };

export function useReviseEditor(ydoc: Y.Doc, documentId: string) {
  const containerRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<EditorHandle | null>(null);
  const rc = useRef(new Compartment());
  const sc = useRef(new Compartment());
  const [annManager, setAnnManager] = useState<AnnotationManager | null>(null);
  const [focusMode, setFocusMode] = useState(false);
  const [lintIgnore, setLintIgnore] = useState<LintIgnoreState>(EMPTY_IGNORE_STATE);
  const [contextMenuPos, setContextMenuPos] = useState<{ x: number; y: number } | null>(null);
  const [hasSelection, setHasSelection] = useState(false);
  const [spellHit, setSpellHit] = useState<{ word: string; from: number; to: number } | null>(null);
  const spellHitRef = useRef<{ word: string; from: number; to: number } | null>(null);
  const [osSpell, setOsSpell] = useState(false);
  const saved = useRef<{ from: number; to: number } | null>(null);
  const [editorView, setEditorView] = useState<EditorView | null>(null);
  const { setActiveHeading, setActiveAnnotationId, setActiveSuggestionId } = useWorkspace();
  const { settings } = useSettingsStore();
  const grammarScan = useProseScanStore((s) => s.grammar);
  const localLlmIssues = useProseScanStore((s) => s.localLlmIssues);

  useEffect(() => {
    void osSpellAvailable().then(setOsSpell);
  }, []);

  // The editor is built once, so anything the extensions read at keystroke
  // time has to come through a ref. Passing the values directly would freeze
  // whatever they were when the document opened — which is exactly why
  // toggling prose lint on used to do nothing until the view was remounted.
  const autoCorrectRef = useRef<AutoCorrectOptions>({ corrections: true, smartPunctuation: true });
  autoCorrectRef.current = {
    corrections: settings.autoCorrect ?? true,
    smartPunctuation: settings.smartPunctuation ?? true,
    language: settings.localLlmLanguage,
  };
  const trackChangesAuthorRef = useRef<string | undefined>(undefined);
  const perms = useWorkspacePermissions();
  const authorId = useAuthorId();
  trackChangesAuthorRef.current = settings.trackChanges ? authorId : undefined;
  const ignoredAutocorrectRef = useRef<Set<string>>(new Set());
  const ruleStats = useWriterProfileStore((s) => s.profile.ruleStats);
  const personalDictionary = useWriterProfileStore((s) => s.profile.personalDictionary);
  const baselineRecorded = useRef<Y.Doc | null>(null);
  const annManagerRef = useRef<AnnotationManager | null>(null);
  const sugManagerRef = useRef<SuggestionManager | null>(null);

  const awareness = useAwareness(ydoc, documentId);
  useFocusModeAttribute(focusMode);

  // This view renders the same inline image previews as the write view, so it
  // needs the same resolution. Without it, relative references resolved against
  // whichever document the write view had opened last.
  useDocumentAssets(ydoc, editorView, (() => {
    if (!ydoc || !documentId) return null;
    return getContextFromYdoc(ydoc);
  })());

  // Main editor setup
  useEffect(() => {
    if (!containerRef.current || !ydoc || !documentId || !awareness) return;
    const syncMeta = () => {
      const meta = ydoc.getMap("meta");
      setFocusMode((meta.get("focus_mode") as boolean) || false);
      setLintIgnore(readIgnore(ydoc));
      ignoredAutocorrectRef.current = new Set(readStr(meta.get("ignored_autocorrect_words")));
    };
    syncMeta();
    const obs = () => syncMeta();
    ydoc.getMap("meta").observe(obs);

    const aMgr = new AnnotationManager(ydoc, documentId);
    annManagerRef.current = aMgr;
    setAnnManager(aMgr);

    const sMgr = new SuggestionManager(ydoc, documentId);
    sugManagerRef.current = sMgr;

    // Rebuilt when the lists change or the document does, not on every caret
    // move — resolving an anchor means decoding it, and this ran once per note
    // per keystroke.
    let annIndex = new AnchorIndex(aMgr.getAnnotations(), ydoc);
    let sugIndex = new AnchorIndex(sMgr.getSuggestions(), ydoc);
    const reindexAnnotations = () => { annIndex = new AnchorIndex(aMgr.getAnnotations(), ydoc); };
    const reindexSuggestions = () => { sugIndex = new AnchorIndex(sMgr.getSuggestions(), ydoc); };
    aMgr.observe(reindexAnnotations);
    sMgr.observe(reindexSuggestions);

    const cl = EditorView.updateListener.of((u) => {
      if (!u.selectionSet && !u.docChanged) return;
      if (u.docChanged) { reindexAnnotations(); reindexSuggestions(); }
      setActiveHeading(getActiveHeading(u.state));
      const pos = u.state.selection.main.head;
      setActiveAnnotationId(annIndex.at(pos));
      setActiveSuggestionId(sugIndex.at(pos));
    });

    const updateIgnoreMeta = (updater: (current: LintIgnoreState) => LintIgnoreState) => {
      const next = updater(readIgnore(ydoc));
      const meta = ydoc.getMap("meta");
      ydoc.transact(() => {
        meta.set("ignored_lint_item_ids", next.ignoredItemIds);
        meta.set("ignored_lint_rules", next.ignoredRules);
        meta.set("resolved_lint_item_ids", next.resolvedItemIds);
      });
    };

    const handle = createEditor(containerRef.current, ydoc.getText("markdown"), awareness, [
      cl,
      suggestionsExtension(
        ydoc.getText("markdown"),
        sMgr,
        () => trackChangesAuthorRef.current,
      ),
      formattingKeymap,
      imageDropExtension((): ImageContext | null => getContextFromYdoc(ydoc)),
      imageInteractionFacet.of({
        documentId,
        ydoc,
        authorId,
        annotationManager: aMgr,
      }),
      sc.current.of(EditorView.contentAttributes.of({ spellcheck: String(settings.spellCheck ?? true) })),
      // The compartment has to be in the configuration to be reconfigurable.
      // Without this line `setEditorReadOnly` below dispatched against a
      // compartment the editor had never heard of, so revise mode could not be
      // made read-only at all — the call succeeded and changed nothing.
      rc.current.of(EditorState.readOnly.of(false)),
      // Revise is the only stage that lints and the only stage that corrects.
      // Write stays a blank page you can type into without being argued with.
      proseLintExtension({
        onActivate: (issue) => useLintSelection.getState().setActiveIssueId(issue?.id ?? null),
        onIgnoreOnce: (issue) => {
          updateIgnoreMeta((c) => ({ ...c, ignoredItemIds: addUnique(c.ignoredItemIds, issue.id) }));
          noteDismissed(issue);
        },
        onIgnoreRule: (issue) => {
          updateIgnoreMeta((c) => ({ ...c, ignoredRules: addUnique(c.ignoredRules, issue.rule) }));
          noteDismissed(issue);
        },
      }),
      autoCorrectExtension(() => autoCorrectRef.current, {
        getIgnoredWords: () => {
          const merged = new Set(ignoredAutocorrectRef.current);
          if (useSettingsStore.getState().settings.adaptiveLearning) {
            for (const word of useWriterProfileStore.getState().profile.personalDictionary) {
              merged.add(word);
            }
          }
          return merged;
        },
        onUndoCorrection: ({ original }) => {
          const lower = original.toLowerCase();
          if (ignoredAutocorrectRef.current.has(lower)) return;
          const next = [...ignoredAutocorrectRef.current, lower];
          ydoc.getMap("meta").set("ignored_autocorrect_words", next);
          ignoredAutocorrectRef.current = new Set(next);
          if (useSettingsStore.getState().settings.adaptiveLearning) {
            useWriterProfileStore.getState().learnWord(lower);
          }
          showToast(`Kept "${original}" — won't autocorrect again.`);
        },
      }),
      // Revise renders existing references but does not insert new ones, so
      // `@` stays inert here.
    ], aMgr, { mode: 'revise' });
    handleRef.current = handle;
    setEditorView(handle.view);
    const initial = useSettingsStore.getState().settings;
    handle.view.dispatch({
      effects: [
        refreshInlinePreviewEffect.of(),
        setLintFilterEffect.of({ tiers: initial.reviewTiers, lens: false }),
      ],
    });
    // Autofocus so the cursor is blinking immediately
    handle.view.focus();

    handle.view.dispatch({ effects: setSuggestionsEffect.of(sMgr.getSuggestions()) });
    const sugCb = () => { if (handle.view.dom.isConnected) handle.view.dispatch({ effects: setSuggestionsEffect.of(sMgr.getSuggestions()) }); };
    sMgr.observe(sugCb);

    const cm = (e: MouseEvent) => {
      e.preventDefault();
      const v = handleRef.current?.view;
      if (!v) return;
      const { from, to } = v.state.selection.main;
      saved.current = { from, to };
      setHasSelection(from !== to);
      const click = v.posAtCoords({ x: e.clientX, y: e.clientY }) ?? from;
      const hit = wordAt(v.state.doc.toString(), click);
      spellHitRef.current = hit;
      setSpellHit(hit);
      setContextMenuPos({ x: e.clientX, y: e.clientY });
    };
    containerRef.current.addEventListener("contextmenu", cm);

    return () => {
      ydoc.getMap("meta").unobserve(obs);
      sMgr.unobserve(sugCb);
      aMgr.unobserve(reindexAnnotations);
      sMgr.unobserve(reindexSuggestions);
      containerRef.current?.removeEventListener("contextmenu", cm);
      handle.destroy();
      handleRef.current = null;
      annManagerRef.current = null;
      sugManagerRef.current = null;
      setActiveHeading(null); setActiveAnnotationId(null); setActiveSuggestionId(null);
    };
  }, [ydoc, documentId, awareness, setActiveHeading, setActiveAnnotationId, setActiveSuggestionId, authorId]);

  useEditorNavigation(handleRef);
  useEditorAppearance(handleRef.current, settings, sc.current);

  useEffect(() => {
    if (handleRef.current) {
      handleRef.current.view.dispatch({
        effects: setFocusModeEffect.of(focusMode),
      });
    }
  }, [focusMode]);

  /**
   * Keeps the highlights current.
   *
   * Readability and inclusive language are computed here and cost nothing but
   * a short debounce, which is why the sentence colours track the sentence you
   * are editing. Grammar results arriving from Rust, an ignore choice being
   * made, and the setting being toggled all push through the same function, so
   * there is one code path instead of the two that had already drifted apart.
   */
  useEffect(() => {
    if (!ydoc) return;
    const ytext = ydoc.getText("markdown");
    let timer: ReturnType<typeof setTimeout> | null = null;

    const push = () => {
      const handle = handleRef.current;
      if (!handle) return;
      if (!settings.grammarCheck) {
        handle.updateLintIssues([]);
        return;
      }
      const doc = handle.view.state.doc.toString();
      const { issues } = analyzeDocument(
        doc,
        useProseScanStore.getState().grammar,
        readIgnore(ydoc),
        {
          hideSpelling: Boolean(settings.spellCheck && osSpell),
          includeGrammar: settings.grammarCheck,
        },
      );
      handle.updateLintIssues(
        buildReviewIssues(issues, useProseScanStore.getState().localLlmIssues, doc, {
          adaptive: settings.adaptiveLearning,
          ruleStats,
          dictionary: new Set(personalDictionary),
        }),
      );
    };

    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(push, 150);
    };

    push();
    ytext.observe(schedule);
    window.addEventListener("editor-refresh-lint", push);
    return () => {
      if (timer) clearTimeout(timer);
      ytext.unobserve(schedule);
      window.removeEventListener("editor-refresh-lint", push);
    };
  }, [ydoc, settings.grammarCheck, settings.spellCheck, settings.adaptiveLearning, grammarScan, localLlmIssues, lintIgnore, osSpell, ruleStats, personalDictionary]);

  useEffect(() => {
    const view = handleRef.current?.view;
    if (!view) return;
    view.dispatch({
      effects: setLintFilterEffect.of({ tiers: settings.reviewTiers, lens: false }),
    });
  }, [settings.reviewTiers, editorView]);

  /** Registers the typed command bridge between the sidebar and this editor. */
  useEffect(() => {
    if (!documentId) return;

    const revealIssue = (issue: LintIssue) => {
      const view = handleRef.current?.view;
      if (view) revealLintIssue(view, issue);
    };

    const applyFix = (issue: LintIssue, replacement: string) => {
      const view = handleRef.current?.view;
      if (!view) return;
      const current = getLintIssues(view).find((held) => held.id === issue.id) ?? issue;
      const to = Math.min(current.to, view.state.doc.length);
      const from = Math.min(current.from, to);
      if (view.state.doc.sliceString(from, to) !== issue.match) return;
      dispatchEdit(view, { changes: { from, to, insert: replacement }, selection: { anchor: from + replacement.length } }, "input.replace");
    };

    const applyCorrectionEdits = (
      edits: { from: number; to: number; insert: string; original: string }[],
      options: { trackChanges: boolean },
    ) => {
      const view = handleRef.current?.view;
      if (!view || view.state.readOnly || edits.length === 0) return 0;
      const doc = view.state.doc;
      const safe = edits.filter(
        (edit) => edit.to <= doc.length && doc.sliceString(edit.from, edit.to) === edit.original,
      );
      if (safe.length === 0) return 0;
      const spec = {
        changes: safe.map(({ from, to, insert }) => ({ from, to, insert })),
        ...(options.trackChanges ? { annotations: Transaction.userEvent.of("input.replace") } : {}),
      };
      view.dispatch(spec);
      return safe.length;
    };

    const stepIssue = (direction: number) => {
      const view = handleRef.current?.view;
      if (!view) return;
      const { reviewTab } = useLintSelection.getState();

      type NavTarget =
        | { kind: "lint"; from: number; to: number; issue: LintIssue }
        | { kind: "suggestion"; from: number; to: number; id: string }
        | { kind: "note"; from: number; to: number; id: string };

      const targets: NavTarget[] = [];

      if (reviewTab === "issues") {
        for (const issue of getVisibleLintIssues(view)) {
          targets.push({ kind: "lint", from: issue.from, to: issue.to, issue });
        }
      }

      if (reviewTab === "changes") {
        const sugs = sugManagerRef.current?.getSuggestions().filter((s) => !s.resolved) ?? [];
        for (const sug of sugs) {
          const startAbs = toAbsolute(sug.start_pos, ydoc);
          const endAbs = toAbsolute(sug.end_pos, ydoc);
          if (startAbs && endAbs) {
            targets.push({ kind: "suggestion", from: startAbs.index, to: endAbs.index, id: sug.id });
          }
        }
      }

      if (reviewTab === "notes") {
        const anns = annManagerRef.current?.getAnnotations().filter((a) => !a.resolved) ?? [];
        for (const ann of anns) {
          const startAbs = toAbsolute(ann.start_pos, ydoc);
          const endAbs = toAbsolute(ann.end_pos, ydoc);
          if (startAbs && endAbs) {
            targets.push({ kind: "note", from: startAbs.index, to: endAbs.index, id: ann.id });
          }
        }
      }

      if (targets.length === 0) return;
      targets.sort((a, b) => a.from - b.from || a.to - b.to);

      const pos = view.state.selection.main.head;
      const next = direction < 0
        ? [...targets].reverse().find((t) => t.from < pos) ?? targets[targets.length - 1]
        : targets.find((t) => t.from > pos) ?? targets[0];

      if (next.kind === "lint") {
        revealLintIssue(view, next.issue);
      } else {
        const from = Math.max(0, Math.min(next.from, view.state.doc.length));
        view.dispatch({
          selection: { anchor: from },
          effects: EditorView.scrollIntoView(from, { y: "center", yMargin: 80 }),
        });
        view.focus();
        if (next.kind === "suggestion") {
          setActiveSuggestionId(next.id);
          setActiveAnnotationId(null);
        } else {
          setActiveAnnotationId(next.id);
          setActiveSuggestionId(null);
        }
        useLintSelection.getState().setActiveIssueId(null);
      }
    };

    useLintSelection.getState().registerHandlers(documentId, {
      revealIssue,
      applyFix,
      stepIssue,
      applyCorrectionEdits,
      getDocText: () => handleRef.current?.view.state.doc.toString() ?? "",
    });

    return () => {
      useLintSelection.getState().registerHandlers(documentId, null);
      useLintSelection.getState().setActiveIssueId(null);
    };
  }, [documentId, ydoc, setActiveAnnotationId, setActiveSuggestionId]);

  const handleCopy = useCallback(async () => {
    const v = handleRef.current?.view, s = saved.current;
    if (!v || !s || s.from === s.to) return;
    try { await navigator.clipboard.writeText(v.state.doc.sliceString(s.from, s.to)); } catch { showToast('Could not copy to the clipboard.'); }
  }, []);

  const handleCut = useCallback(async () => {
    const v = handleRef.current?.view, s = saved.current;
    if (!v || !s || s.from === s.to) return;
    try { await navigator.clipboard.writeText(v.state.doc.sliceString(s.from, s.to)); } catch { showToast('Could not cut to the clipboard.'); }
    dispatchEdit(v, { changes: { from: s.from, to: s.to, insert: "" }, selection: { anchor: s.from } }, "delete");
  }, []);

  const handlePaste = useCallback(async () => {
    const v = handleRef.current?.view;
    if (!v) return;
    let text = "";
    try { text = await navigator.clipboard.readText(); } catch { showToast('Could not read the clipboard.'); return; }
    const s = saved.current ?? v.state.selection.main;
    dispatchEdit(v, { changes: { from: s.from, to: s.to, insert: text }, selection: { anchor: s.from + text.length } }, "input.paste");
  }, []);

  const handleDelete = useCallback(() => {
    const v = handleRef.current?.view, s = saved.current;
    if (!v || !s || s.from === s.to) return;
    dispatchEdit(v, { changes: { from: s.from, to: s.to, insert: "" }, selection: { anchor: s.from } }, "delete");
  }, []);

  const handleAddNote = useCallback(async (noteText: string) => {
    if (!annManager) return;
    const v = handleRef.current?.view, s = saved.current;
    if (!v || !s) return;
    // The sidebar guards every other way of touching a note; this path had none
    // at all, so the context menu was a way around the permission check.
    if (!(await guardRepoPermission(perms.canReviseFile(), "add notes"))) return;
    const ytext = ydoc.getText("markdown");
    const st = Y.createRelativePositionFromTypeIndex(ytext, s.from, -1);
    const en = Y.createRelativePositionFromTypeIndex(ytext, s.to, -1);
    annManager.addAnnotation(uuid(), documentId, authorId, st, en, v.state.doc.sliceString(s.from, s.to), noteText);
  }, [annManager, ydoc, documentId, authorId, perms]);

  const handleInsertLink = useCallback(() => {
    const v = handleRef.current?.view;
    if (!v) return;
    linkCommand.apply(v);
  }, []);

  const handleReplaceWord = useCallback((replacement: string) => {
    const v = handleRef.current?.view;
    const hit = spellHitRef.current;
    if (!v || !hit) return;
    if (v.state.doc.sliceString(hit.from, hit.to) !== hit.word) return;
    dispatchEdit(
      v,
      { changes: { from: hit.from, to: hit.to, insert: replacement }, selection: { anchor: hit.from + replacement.length } },
      "input.replace",
    );
  }, []);

  const setEditorReadOnly = useCallback((ro: boolean) => {
    setEditorReadOnlyOn(handleRef.current, rc.current, ro);
  }, []);


  return { containerRef, annManager, focusMode, contextMenuPos, hasSelection, spellHit, setEditorReadOnly, handleCopy, handleCut, handlePaste, handleDelete, handleAddNote, handleInsertLink, handleReplaceWord, onCloseContextMenu: useCallback(() => setContextMenuPos(null), []) };
}
