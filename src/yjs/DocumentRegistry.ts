import * as Y from "yjs";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "../filesystem/tauriCommands";
import { diff_match_patch } from "diff-match-patch";
import { create } from "zustand";
import { getSettings } from "../settings/settingsStore";
import { Awareness } from "y-protocols/awareness";
import { ROOM_SEED_ORIGIN, deterministicSeed, seedIfEmpty } from "./roomSeed";
import { generateDraftFromMarkdown } from "./draftUtils";
import { saveToLocalDb, syncDraftNodesToDb, loadDocData, applyDocData, buildDocSavePayload } from "./documentSync";
import { sweepLocalAssets } from "../images/assetGc";
import { dirOf } from "../images/imageContext";
import { showToast } from "../lib/toast";

export type SaveStatus = "idle" | "saving" | "saved" | "error";

interface SaveStatusStore {
  statusByDoc: Record<string, SaveStatus>;
  errorByDoc: Record<string, string>;
  setStatus: (documentId: string, status: SaveStatus, error?: string) => void;
  clear: (documentId: string) => void;
}

export const useSaveStatusStore = create<SaveStatusStore>((set) => ({
  statusByDoc: {},
  errorByDoc: {},
  setStatus: (documentId, status, error) =>
    set((state) => {
      const nextStatus = { ...state.statusByDoc, [documentId]: status };
      const nextError = { ...state.errorByDoc };
      if (status === "error" && error) nextError[documentId] = error;
      else delete nextError[documentId];
      return { statusByDoc: nextStatus, errorByDoc: nextError };
    }),
  clear: (documentId) =>
    set((state) => {
      if (!(documentId in state.statusByDoc) && !(documentId in state.errorByDoc)) return state;
      const nextStatus = { ...state.statusByDoc };
      const nextError = { ...state.errorByDoc };
      delete nextStatus[documentId];
      delete nextError[documentId];
      return { statusByDoc: nextStatus, errorByDoc: nextError };
    }),
}));

interface DirtyDocsStore {
  dirtyDocs: Set<string>;
  setDirty: (documentId: string, isDirty: boolean) => void;
}

export const useDirtyDocsStore = create<DirtyDocsStore>((set) => ({
  dirtyDocs: new Set<string>(),
  setDirty: (documentId, isDirty) =>
    set((state) => {
      const next = new Set(state.dirtyDocs);
      if (isDirty) next.add(documentId);
      else next.delete(documentId);
      return { dirtyDocs: next };
    }),
}));

const dmp = new diff_match_patch();

/** How long a recently saved snapshot is remembered to suppress delayed watcher echoes. */
const WATCHER_ECHO_WINDOW_MS = 10_000;
const MAX_RECENT_SAVES = 10;
/** Transaction origins that hydrate or mirror existing state rather than representing user edits. */
const NON_DIRTY_ORIGINS = new Set(["load-annotations", "external-watcher"]);

/** How often the autosave loop runs, and so how often anything is written. */
const AUTOSAVE_INTERVAL_MS = 5000;

/**
 * Floor between automatic snapshots. History is capped per document
 * (`MAX_SNAPSHOTS` in `commands/snapshots.rs`), so cadence buys depth: at one
 * per autosave the cap held minutes, at one per two minutes it holds hours.
 */
const AUTO_SNAPSHOT_INTERVAL_MS = 2 * 60 * 1000;

export class DocumentRegistry {
  private acquiring = new Map<string, Promise<Y.Doc>>();
  private docs = new Map<
    string,
    { doc: Y.Doc; refs: number; interval?: any; isCloud: boolean; awareness: Awareness }
  >();
  private unlistenFileChanged: (() => void) | null = null;
  /** Recently saved markdown snapshots per doc, to suppress delayed watcher echoes. */
  private recentSaves = new Map<string, Array<{ content: string; at: number }>>();
  /** Monotonic counter incremented on every observable edit, so async saves never clear newer dirty edits. */
  private editVersion = new Map<string, number>();
  /** In-flight save promise per doc, serializing autosave and manual save writes. */
  private saving = new Map<string, Promise<boolean>>();
  /** Releases that arrived while an acquire was still in flight. */
  private pendingReleases = new Map<string, number>();

  constructor() {
    this.initWatcher();
  }

  /**
   * Whether a document's content is owned by the sync server.
   *
   * This is a property of the *document*, not of the workspace you happen to be
   * in. A file on disk is a local document even when a team workspace is open:
   * a team workspace still lists every markdown file in the folder you opened,
   * and those files have no `cloud_documents` record for a server to sync from.
   *
   * Getting this wrong destroys files. Cloud documents deliberately skip local
   * seeding — the server supplies their content — so treating a local file as a
   * cloud document opens it blank, and the next autosave writes that blank back
   * over the file on disk.
   */
  /**
   * The awareness instance for a document, for as long as it is open.
   *
   * Owned here rather than by the provider, because the editor binds its cursor
   * extension to whatever instance exists at mount and never looks again.
   * Creating one inside the provider meant an editor mounted before the room
   * connected — which is every editor, since connecting needs a network round
   * trip — stayed bound to a private instance with no peers in it. Cursors
   * rendered for nobody, and the cause looked like a transport failure rather
   * than the object-lifetime mistake it was.
   */
  awarenessFor(documentId: string): Awareness | null {
    return this.docs.get(documentId)?.awareness ?? null;
  }

  private recordSavedContent(documentId: string, content: string): void {
    const now = Date.now();
    const prev = this.recentSaves.get(documentId) ?? [];
    const fresh = prev.filter(
      (entry) => now - entry.at < WATCHER_ECHO_WINDOW_MS && entry.content !== content,
    );
    fresh.push({ content, at: now });
    if (fresh.length > MAX_RECENT_SAVES) {
      fresh.splice(0, fresh.length - MAX_RECENT_SAVES);
    }
    this.recentSaves.set(documentId, fresh);
  }

  private wasRecentlySaved(documentId: string, content: string): boolean {
    const list = this.recentSaves.get(documentId);
    if (!list || list.length === 0) return false;
    const now = Date.now();
    const fresh = list.filter((entry) => now - entry.at < WATCHER_ECHO_WINDOW_MS);
    if (fresh.length !== list.length) {
      this.recentSaves.set(documentId, fresh);
    }
    return fresh.some((entry) => entry.content === content);
  }

  private async persistDocument(
    documentId: string,
    doc: Y.Doc,
    options: { notifyOnError?: boolean } = {},
  ): Promise<boolean> {
    const run = async (): Promise<boolean> => {
      const versionAtStart = this.editVersion.get(documentId) ?? 0;
      const text = doc.getText("markdown").toString();
      useSaveStatusStore.getState().setStatus(documentId, "saving");
      try {
        await saveToLocalDb(doc, documentId);
        await syncDraftNodesToDb(doc, documentId);
        this.recordSavedContent(documentId, text);
        if ((this.editVersion.get(documentId) ?? 0) === versionAtStart) {
          useDirtyDocsStore.getState().setDirty(documentId, false);
        }
        useSaveStatusStore.getState().setStatus(documentId, "saved");
        return true;
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        useSaveStatusStore.getState().setStatus(documentId, "error", message);
        if (options.notifyOnError) {
          showToast(`Save failed: ${message}`, 4000);
        }
        console.error("Failed to save document:", e);
        return false;
      }
    };

    const previous = this.saving.get(documentId);
    const current = previous ? previous.then(run, run) : run();
    this.saving.set(documentId, current);
    try {
      return await current;
    } finally {
      if (this.saving.get(documentId) === current) {
        this.saving.delete(documentId);
      }
    }
  }

  private async initWatcher() {
    try {
      this.unlistenFileChanged = await listen("file-changed", (event: any) => {
        const { document_id, content } = event.payload;
        const entry = this.docs.get(document_id);
        if (!entry) return;

        if (this.wasRecentlySaved(document_id, content)) return;

        const ytext = entry.doc.getText("markdown");
        const currentText = ytext.toString();
        if (currentText === content) return;

        const diffs = dmp.diff_main(currentText, content);
        dmp.diff_cleanupSemantic(diffs);
        entry.doc.transact(() => {
          let cursor = 0;
          for (const [op, text] of diffs) {
            if (op === 1) { ytext.insert(cursor, text); cursor += text.length; }
            else if (op === -1) { ytext.delete(cursor, text.length); }
            else if (op === 0) { cursor += text.length; }
          }
        }, "external-watcher");
      });
    } catch (e) {
      console.error("Failed to initialize file watcher listener", e);
    }
  }

  async acquire(documentId: string): Promise<Y.Doc> {
    const existing = this.docs.get(documentId);
    if (existing) { existing.refs++; return existing.doc; }

    // A release that arrives before the acquire resolves is recorded here.
    // `docs.set` happens at the end of the async body, so such a release used to
    // find no entry, no-op, and leave the document, its autosave interval, and
    // its provider alive for the rest of the session.
    const pendingReleases = this.pendingReleases.get(documentId) ?? 0;
    this.pendingReleases.set(documentId, pendingReleases);

    const alreadyAcquiring = this.acquiring.get(documentId);
    if (alreadyAcquiring) {
      const doc = await alreadyAcquiring;
      const entry = this.docs.get(documentId);
      if (entry) entry.refs++;
      return doc;
    }

    const acquirePromise = (async () => {
      const doc = new Y.Doc();
      // A document is "cloud" only if the sync server owns its content. Nothing
      // does today — every document is a file on disk, and a room is a live
      // session over that file rather than a different home for it. The flag
      // stays because `applyDocData` uses it to decide whether to seed from the
      // local record, and seeding a server-owned document from a blank local
      // one is how files used to get emptied.
      const isCloud = false;
      try {
        const { data, parsed } = await loadDocData(documentId);
        applyDocData(doc, data, parsed, { isCloud });

        const ytext = doc.getText("markdown");
        const draftText = doc.getText("draft");
        this.recordSavedContent(documentId, ytext.toString());

        // Local documents only. The outline is deterministic content with
        // non-deterministic authorship, so two peers generating it each
        // inserted their own copy into the shared draft. Cloud documents get
        // theirs from the sync server's one-time bootstrap.
        if (!isCloud && !parsed.draft && !parsed.yjs_state && parsed.markdown) {
          const generatedDraft = generateDraftFromMarkdown(parsed.markdown, false);
          if (generatedDraft) draftText.insert(0, generatedDraft);
        }

        const handleUpdate = (_event: unknown, transaction: Y.Transaction) => {
          if (typeof transaction.origin === "string" && NON_DIRTY_ORIGINS.has(transaction.origin)) {
            return;
          }
          this.editVersion.set(documentId, (this.editVersion.get(documentId) ?? 0) + 1);
          useDirtyDocsStore.getState().setDirty(documentId, true);
        };
        ytext.observe(handleUpdate);
        draftText.observe(handleUpdate);

        // Text is not the only thing worth saving. Replies, resolutions,
        // suggestion records and hidden lint rules all live in these maps, and
        // the autosave interval below returns early unless the document is
        // dirty — so without these, resolving a note and closing the document
        // threw the resolution away unless you happened to type afterwards.
        doc.getMap("annotations").observeDeep(handleUpdate);
        doc.getMap("suggestions").observeDeep(handleUpdate);
        doc.getMap("meta").observeDeep(handleUpdate);
      } catch (e) {
        console.error("Failed to acquire document:", e);
      }

      let lastSnapshotText = doc.getText("markdown").toString();
      let lastSnapshotAt = 0;
      const interval = setInterval(async () => {
        const text = doc.getText("markdown").toString();

        const isDirty = useDirtyDocsStore.getState().dirtyDocs.has(documentId);
        if (!isDirty) return;

        const { autoSave } = getSettings();
        if (!autoSave) return;

        const saved = await this.persistDocument(documentId, doc);
        if (!saved) return;

        // Autosave runs on this interval, but history does not need to. At one
        // snapshot per save the fifty-entry cap held only a few minutes of
        // work, so the oldest — and most useful — versions were always the
        // first to go. The floor buys hours of depth from the same cap.
        const now = Date.now();
        const changed = text !== lastSnapshotText && text.trim().length > 0;
        if (changed && now - lastSnapshotAt >= AUTO_SNAPSHOT_INTERVAL_MS) {
          lastSnapshotText = text;
          lastSnapshotAt = now;
          const wordCount = text.trim().split(/\s+/).length;
          try {
            await invoke("save_snapshot", {
              documentId,
              snapshot: Array.from(Y.encodeStateAsUpdate(doc)),
              // The IPC contract is camelCase. Sent as `word_count` this was
              // silently dropped, and every version showed a blank word count.
              wordCount,
            });
          } catch (e) {
            // No workspace open, most often. Unhandled, this rejected the
            // interval callback with nothing to catch it.
            console.error("Auto-snapshot failed:", e);
          }
        }
      }, AUTOSAVE_INTERVAL_MS);

      // Settle any releases that landed while this was in flight.
      const deferred = this.pendingReleases.get(documentId) ?? 0;
      this.pendingReleases.delete(documentId);
      const refs = 1 - deferred;

      // Created here, with the document, and living exactly as long as it does.
      // The editor binds to this instance at mount; a room attaching later
      // joins it rather than replacing it.
      const awareness = new Awareness(doc);

      this.docs.set(documentId, { doc, refs, interval, isCloud, awareness });
      if (refs <= 0) {
        this.teardown(documentId);
        return doc;
      }

      return doc;
    })();

    this.acquiring.set(documentId, acquirePromise);
    try { return await acquirePromise; }
    finally { this.acquiring.delete(documentId); }
  }

  private teardown(documentId: string): void {
    const entry = this.docs.get(documentId);
    if (!entry) return;
    clearInterval(entry.interval);

    const shouldFlushLocal =
      getSettings().autoSave && useDirtyDocsStore.getState().dirtyDocs.has(documentId);

    this.docs.delete(documentId);
    this.editVersion.delete(documentId);
    this.recentSaves.delete(documentId);

    const dispose = () => {
      useSaveStatusStore.getState().clear(documentId);
      entry.awareness.destroy();
      entry.doc.destroy();
    };

    const localFlush = shouldFlushLocal
      ? this.persistDocument(documentId, entry.doc).catch(() => false)
      : this.saving.get(documentId);

    if (localFlush) {
      void localFlush.finally(dispose);
    } else {
      dispose();
    }
  }

  release(documentId: string): void {
    const existing = this.docs.get(documentId);
    if (!existing) {
      // Still acquiring: record it so the acquire can settle the balance.
      if (this.acquiring.has(documentId)) {
        this.pendingReleases.set(documentId, (this.pendingReleases.get(documentId) ?? 0) + 1);
      }
      return;
    }
    existing.refs--;
    if (existing.refs > 0) return;
    this.teardown(documentId);
  }

  async saveDocument(documentId: string): Promise<boolean> {
    const entry = this.docs.get(documentId);
    if (!entry) return false;

    const { doc } = entry;
    const saved = await this.persistDocument(documentId, doc, { notifyOnError: true });
    if (!saved) return false;

    // On explicit save only, never on autosave: a sweep right after every
    // keystroke pause would keep racing edits in progress. Unreferenced files
    // are moved to `.assets/trash`, and only once they are a day old.
    const filePath = doc.getMap("meta").get("file_path") as string | undefined;
    if (filePath) {
      const docDir = dirOf(filePath);
      if (docDir) {
        sweepLocalAssets(doc, docDir)
          .then(({ trashed }) => {
            if (trashed.length > 0) {
              console.info(`[assets] Moved ${trashed.length} unreferenced image(s) to .assets/trash`);
            }
          })
          .catch((e) => console.warn("[assets] Sweep failed:", e));
      }
    }
    return true;
  }

  /** Updates the in-memory `file_path` after Save As without leaving the doc falsely dirty. */
  async updateDocumentPath(documentId: string, filePath: string): Promise<void> {
    const entry = this.docs.get(documentId);
    if (!entry) return;
    const wasDirty = useDirtyDocsStore.getState().dirtyDocs.has(documentId);
    const versionBefore = this.editVersion.get(documentId) ?? 0;
    entry.doc.getMap("meta").set("file_path", filePath);
    if (!wasDirty && (this.editVersion.get(documentId) ?? 0) === versionBefore + 1) {
      await this.persistDocument(documentId, entry.doc);
    }
  }

  getActive(): string[] {
    return Array.from(this.docs.keys());
  }

  /**
   * Snapshot of currently open documents' live markdown buffers so reference
   * search and transclusion sync see unsaved edits immediately.
   */
  getOpenDocuments(): Array<{ documentId: string; filePath?: string; markdown: string }> {
    const out: Array<{ documentId: string; filePath?: string; markdown: string }> = [];
    for (const [documentId, entry] of this.docs.entries()) {
      const filePath = entry.doc.getMap("meta").get("file_path") as string | undefined;
      const markdown = entry.doc.getText("markdown").toString();
      out.push({ documentId, filePath, markdown });
    }
    return out;
  }
}

export const registry = new DocumentRegistry();
