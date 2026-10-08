import * as Y from "yjs";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "../filesystem/tauriCommands";
import { diff_match_patch } from "diff-match-patch";
import { create } from "zustand";
import { getSettings } from "../settings/settingsStore";
import { getCurrentUser } from "../auth/session";
import { useSyncStatusStore } from "../cloud/syncStatusStore";
import { Awareness } from "y-protocols/awareness";
import { RoomProvider, type PresenceData } from "../collab/RoomProvider";
import { buildClaim, type RoomCoordinate } from "../collab/roomClaim";
import { useRoomStore } from "../collab/roomStore";
import type { RoomRole } from "../collab/roomProtocol";
import { getCollabSocketUrl } from "../api/serverUrl";
import { requestGrant, type RoomGrant } from "../collab/roomGrant";
import { ROOM_SEED_ORIGIN, deterministicSeed, seedIfEmpty } from "./roomSeed";
import { reconcileIntoDocument } from "./gitReconcile";
import { generateDraftFromMarkdown } from "./draftUtils";
import { saveToLocalDb, syncDraftNodesToDb, loadDocData, applyDocData, buildDocSavePayload } from "./documentSync";
import { sweepLocalAssets } from "../images/assetGc";
import { assetsForCommit, documentAssetSource, drawingsForCommit } from "../images/assetsForCommit";
import type { FileChange } from "../forge/types";
import { GitBackedDocument, type CommitOutcome, type GitDocumentTarget } from "./gitBackedDocument";
import type { ForgePort } from "../forge/ports";
import { automaticCommitMessage, shouldCommit } from "../forge/commitPolicy";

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

/** Whether a binding still points at the same file on the same branch. */
function sameTarget(a: GitDocumentTarget, b: GitDocumentTarget): boolean {
  return a.repo === b.repo && a.branch === b.branch && a.path === b.path;
}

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
  private providers = new Map<string, RoomProvider>();
  private lastSavedContent = new Map<string, string>();
  /** Releases that arrived while an acquire was still in flight. */
  private pendingReleases = new Map<string, number>();
  /** Documents bound to a file in a repository, by document id. */
  private gitDocs = new Map<string, GitBackedDocument>();
  private gitForges = new Map<string, ForgePort>();
  /** Everyone seen in each document's room this session, keyed by their uid. */
  private contributors = new Map<string, Map<string, { name: string; email: string }>>();
  /** Attachments in flight, so a re-render cannot start a second one. */
  private attaching = new Map<string, Promise<GitBackedDocument | null>>();
  /** When each document last changed, for the idle commit policy. */
  private lastChangeAt = new Map<string, number>();
  /**
   * The commit in flight for a document, if any.
   *
   * Held as a promise rather than a flag because two callers need different
   * things from it: the autosave tick needs to know one is running so it does
   * not start a second, and teardown needs to wait for it before destroying the
   * document out from under it.
   */
  private committing = new Map<string, Promise<unknown>>();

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

  private async initWatcher() {
    try {
      this.unlistenFileChanged = await listen("file-changed", (event: any) => {
        const { document_id, content } = event.payload;
        const entry = this.docs.get(document_id);
        if (!entry) return;

        const lastSaved = this.lastSavedContent.get(document_id);
        if (lastSaved === content) return;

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

        // Local documents only. The outline is deterministic content with
        // non-deterministic authorship, so two peers generating it each
        // inserted their own copy into the shared draft. Cloud documents get
        // theirs from the sync server's one-time bootstrap.
        if (!isCloud && !parsed.draft && !parsed.yjs_state && parsed.markdown) {
          const generatedDraft = generateDraftFromMarkdown(parsed.markdown, false);
          if (generatedDraft) draftText.insert(0, generatedDraft);
        }

        const handleUpdate = () => {
          this.lastChangeAt.set(documentId, Date.now());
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

        // Ahead of the dirty check below, deliberately. An idle document is by
        // definition one that has stopped changing, so an earlier tick has
        // already saved it and cleared the flag — evaluating the idle policy
        // after the early return would mean it never fired at all.
        await this.maybeCommitAutomatically(documentId, 'idle');

        const isDirty = useDirtyDocsStore.getState().dirtyDocs.has(documentId);
        if (!isDirty) return;

        const { autoSave } = getSettings();
        if (autoSave) {
          this.lastSavedContent.set(documentId, text);
          try {
            await saveToLocalDb(doc, documentId);
            await syncDraftNodesToDb(doc, documentId);
          } catch (e) { console.error("Autosave failed:", e); }
        }
        useDirtyDocsStore.getState().setDirty(documentId, false);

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

    // Everything is unregistered up front. The last commit below is asynchronous
    // and the document can be reopened while it runs; leaving these in place
    // would hand the reopened document the entry that is on its way out.
    const lastChangeAt = this.lastChangeAt.get(documentId) ?? 0;
    const git = this.gitDocs.get(documentId);

    // Captured before anything is deleted. This is the closing document's last
    // chance to carry its images: the gatherer reads `file_path` from the entry
    // and the forge from the binding, and both are about to be removed.
    const extraChanges = git ? this.assetGatherer(documentId, git) : undefined;

    this.docs.delete(documentId);
    this.lastChangeAt.delete(documentId);
    this.gitDocs.delete(documentId);
    this.gitForges.delete(documentId);

    const provider = this.providers.get(documentId);
    // The accumulated set, so a commit fired by the room emptying still credits
    // the people who were in it. Read before the map is cleared below.
    const coAuthors = git ? this.coAuthorsFor(documentId) : [];
    // Who commits is the server's decision, not a count taken here.
    //
    // This used to be `provider.peers().length`, read from this peer's own
    // awareness snapshot as it left. Two people closing the document together
    // each saw an empty room and each committed; somebody holding only `read`
    // saw an empty room and failed silently at the forge. The server tracks
    // write access and disconnection order, so it elects — before the last
    // writer leaves, while there is still someone to tell.
    //
    // With no room at all there is nothing to elect between: this machine is
    // the only writer there is, and the local answer is the right one.
    const peersRemaining = provider ? (provider.currentRole().flusher ? 0 : 1) : 0;
    if (provider) { provider.destroy(); this.providers.delete(documentId); }
    this.contributors.delete(documentId);
    useRoomStore.getState().leave(documentId);

    // The awareness outlives the provider but not the document: the editor
    // bound to it is going away with them.
    const dispose = () => {
      entry.awareness.destroy();
      entry.doc.destroy();
    };

    if (!git) { dispose(); return; }

    // A commit is already writing this document's text — most likely one the
    // user asked for as they closed it. Flushing again behind it would commit
    // the same content twice, but it still has to finish before the document it
    // is reading can be destroyed.
    const inFlight = this.committing.get(documentId);
    if (inFlight) {
      void inFlight.finally(dispose);
      return;
    }

    // Destroying the document is deferred until the commit has finished: it
    // reads the text, and on a branch that moved it merges the remote revision
    // back in before writing. Neither survives a destroyed Y.Doc.
    void this.commitIfPolicyAllows({
      git,
      doc: entry.doc,
      reason: 'empty',
      // We are the one leaving, so the room keeps only the others.
      peersRemaining,
      idleMs: Date.now() - lastChangeAt,
      coAuthors,
      extraChanges,
      // Nothing to report to: this peer's socket is already going. The server
      // marks the room as owing a flush when its last writer leaves, and a
      // commit that succeeded here simply means the next joiner finds nothing
      // to do — which is the harmless direction.
    }).finally(dispose);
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

  getProvider(documentId: string): RoomProvider | undefined {
    return this.providers.get(documentId);
  }

  /**
   * Binds an open document to a file in a repository.
   *
   * Uses `attach` rather than `load`: the document is already open, and its
   * text is the working copy read from disk. `load` would merge the branch into
   * text that already contains it. What this establishes is the base revision —
   * the commit the next write is authored against, and so the thing that turns
   * it into a conflict-detecting write rather than an overwrite of whatever
   * anybody else has pushed.
   *
   * Re-binding the same document to a different target replaces the binding,
   * which is what checking out another branch amounts to.
   */
  async attachGitDocument(
    documentId: string,
    forge: ForgePort,
    target: GitDocumentTarget,
  ): Promise<GitBackedDocument | null> {
    const existing = this.gitDocs.get(documentId);
    if (existing && sameTarget(existing.target, target)) return existing;

    const inFlight = this.attaching.get(documentId);
    if (inFlight) {
      const attached = await inFlight;
      if (attached && sameTarget(attached.target, target)) return attached;
    }

    const entry = this.docs.get(documentId);
    if (!entry) return null;

    const attach = (async () => {
      const document = new GitBackedDocument(forge, target, entry.doc.getText("markdown"));
      try {
        await document.attach();
      } catch (e) {
        // Offline, an expired token, a repository the account cannot see. The
        // panel reports it; binding simply does not happen, and the document
        // stays exactly as usable as it was before.
        console.error('[registry] Could not bind the document to its repository:', e);
        return null;
      }
      // The document may have been closed while the branch was being read.
      // Storing the binding now would leak it past teardown.
      if (!this.docs.has(documentId)) return null;
      this.gitDocs.set(documentId, document);
      // Kept alongside the binding because committing needs it for more than
      // the write itself: gathering a commit's images asks the branch what it
      // already holds, and `GitBackedDocument` keeps its forge private.
      this.gitForges.set(documentId, forge);
      return document;
    })();

    this.attaching.set(documentId, attach);
    try { return await attach; }
    finally { this.attaching.delete(documentId); }
  }

  getGitDocument(documentId: string): GitBackedDocument | undefined {
    return this.gitDocs.get(documentId);
  }

  /**
   * Joins the live room for a bound document.
   *
   * Rooms are addressed by where the file lives — repository, branch, path —
   * so everyone who opens it arrives in the same one. That is the whole reason
   * this hangs off the git binding rather than off the document id: an id is
   * generated locally and means nothing on anybody else's machine, which is
   * why two people opening one file could never previously have met.
   *
   * Failure is quiet and total: no server, not signed in, no claim to make. In
   * every case the document stays exactly as usable as it was, just alone.
   */
  async attachRoom(
    documentId: string,
    forge: ForgePort,
    coordinate: RoomCoordinate,
  ): Promise<RoomProvider | null> {
    if (this.providers.has(documentId)) return this.providers.get(documentId)!;
    if (!getCurrentUser()) return null;
    if (!getCollabSocketUrl()) return null;

    const entry = this.docs.get(documentId);
    if (!entry) return null;

    const claim = await buildClaim(forge, coordinate);
    // No claim means the forge could not confirm this account may touch the
    // repository. Joining anyway would be asserting access on a guess.
    if (!claim) return null;

    try {
      const grant = await requestGrant(coordinate, claim);

      // Closed while the grant was in flight, or another attach won the race.
      if (!this.docs.has(documentId) || this.providers.has(documentId)) return null;

      // Before the socket opens, never after: the moment it connects, whatever
      // this document holds is pushed to the room as this machine's own work.
      this.adoptSharedIdentity(documentId);

      const provider = new RoomProvider(grant, entry.doc, entry.awareness, {
        // Already read to build the claim, so publishing it costs nothing —
        // and without it the collaborators panel cannot tell which live peer
        // is which name on the repository.
        login: claim.login,
        renew: async () => {
          const fresh = await buildClaim(forge, coordinate, { refresh: true });
          return fresh ? requestGrant(coordinate, fresh) : null;
        },
        // Access can be lowered while the document is open, once verification
        // catches up with the claim it was joined on. The editor has to hear
        // about it, or somebody carries on typing into a document whose changes
        // the server is already dropping.
        onAccessChange: (access) => {
          if (access === 'none') {
            useRoomStore.getState().leave(documentId);
            return;
          }
          useRoomStore.getState().setAccess(documentId, access);
        },
        onRole: (role) => this.handleRole(documentId, role),
      });

      this.providers.set(documentId, provider);

      // Attribution is a fact about the session, so it is recorded as people
      // arrive rather than read off at commit time — by which point, for the
      // commit that matters most, they have all left.
      provider.onPresence((peers) => this.recordContributors(documentId, peers));

      useRoomStore.getState().join(documentId, {
        roomId: grant.roomId,
        access: grant.access,
        verification: grant.verification,
      });
      return provider;
    } catch (e) {
      console.error('[registry] Could not join the room for this document:', e);
      return null;
    }
  }

  /**
   * Rewrites a document's text under an identity every machine computes alike.
   *
   * The problem this solves is easy to miss and impossible to undo. A CRDT does
   * not recognise text by reading it: every character is an item labelled with
   * *who* authored it. Two people who each opened the same file locally hold
   * the same words under two different sets of labels, so when both join a
   * room, the room keeps both — the document arrives doubled, and no
   * merge afterwards can tell which half to drop.
   *
   * So before connecting, the shared text is re-authored from the committed
   * revision using a fixed author id, which every machine produces byte for
   * byte identically. Whatever this machine had beyond the commit is then
   * layered back on as an ordinary edit, by its real author, as a minimal diff.
   *
   * The cost, stated plainly: comment and suggestion anchors are stored as
   * positions relative to the *old* items, and those items no longer exist, so
   * anchors placed before a document first joined a room do not survive the
   * transition. That is the price of the text acquiring an identity other
   * people can share, and it is paid once per document.
   */
  private adoptSharedIdentity(documentId: string): void {
    const entry = this.docs.get(documentId);
    const git = this.gitDocs.get(documentId);
    if (!entry || !git) return;

    const text = entry.doc.getText('markdown');
    const working = text.toString();
    const committed = git.base.text;

    // Already nothing but the deterministic seed — a document opened fresh in
    // this session, with no local history to replace.
    if (working === committed && seedIfEmpty(entry.doc, committed)) return;

    entry.doc.transact(() => {
      if (text.length > 0) text.delete(0, text.length);
      Y.applyUpdate(entry.doc, deterministicSeed(committed), ROOM_SEED_ORIGIN);
    }, ROOM_SEED_ORIGIN);

    if (working !== committed) {
      // Applied as a diff rather than a rewrite, so this machine's unpushed
      // work arrives in the room as the handful of edits it actually is.
      reconcileIntoDocument(text, committed, working);
    }
  }

  /**
   * Commits a bound document because somebody asked.
   *
   * Goes through the registry rather than straight to the `GitBackedDocument`
   * so the commit carries its co-authors, and so an explicit commit and an
   * automatic one are the same write with the same conflict handling — only the
   * message and the reason for it differ.
   */
  async commitDocument(documentId: string, message: string): Promise<CommitOutcome> {
    const git = this.gitDocs.get(documentId);
    if (!git) {
      return { status: 'failed', error: new Error('This document is not bound to a repository.') };
    }
    const work = git.commit({
      message,
      coAuthors: this.coAuthorsFor(documentId),
      extraChanges: this.assetGatherer(documentId, git),
    });
    this.committing.set(documentId, work.catch(() => undefined));
    try {
      return await work;
    } catch (e) {
      return { status: 'failed', error: e instanceof Error ? e : new Error(String(e)) };
    } finally {
      this.committing.delete(documentId);
    }
  }

  /**
   * Builds the "and these images too" step of a commit.
   *
   * Returned as a closure, and built *before* teardown starts, because the
   * final commit of a closing document runs after its entry has been removed
   * from the registry — by then there is no `file_path` left to look up and no
   * forge to ask. Capturing them here is what lets the last commit of a session
   * carry the pictures in it.
   *
   * Undefined when there is nothing to gather with, which the commit path reads
   * as "just the markdown".
   */
  private assetGatherer(
    documentId: string,
    git: GitBackedDocument,
  ): ((finalText: string) => Promise<FileChange[]>) | undefined {
    const forge = this.gitForges.get(documentId);
    if (!forge) return undefined;

    const filePath = this.docs.get(documentId)?.doc.getMap('meta').get('file_path') as
      | string
      | undefined;
    const docDir = filePath?.includes('/')
      ? filePath.slice(0, filePath.lastIndexOf('/'))
      : undefined;

    const source = documentAssetSource({ documentId, docDir });
    const { repo, branch, path } = git.target;

    return async (finalText: string) => {
      // Images and drawing sources are gathered together because they belong
      // in the same commit: a rendered drawing without its `.excalidraw` is a
      // picture nobody can edit again, and the source without the rendering is
      // a document that does not display for anyone lacking Excalidraw.
      const [images, drawings] = await Promise.all([
        assetsForCommit({ forge, repo, branch, documentPath: path, markdown: finalText, source }),
        drawingsForCommit({ forge, repo, branch, documentPath: path, documentDir: docDir }),
      ]);
      return [...images, ...drawings];
    };
  }

  /**
   * Everyone who was in the document this session, as commit trailers.
   *
   * A collaborative session produces one commit containing several people's
   * writing, and attributing it solely to whoever pressed the button would be a
   * quiet lie about who wrote what. Peers who have hidden their address are
   * dropped rather than given a fabricated one.
   *
   * **Accumulated, not sampled.** This used to read the peers currently
   * connected, which made the trailers empty in the one case that most needed
   * them: the default policy commits when the room empties, and the room
   * emptying is precisely the moment when nobody else is connected. Every
   * automatic commit of a shared session was therefore attributed to one
   * person. Who contributed is a fact about the session, not about the instant
   * the commit happens to fire, so it is recorded as people arrive.
   */
  private coAuthorsFor(documentId: string): Array<{ name: string; email: string }> {
    return [...(this.contributors.get(documentId)?.values() ?? [])];
  }

  /**
   * Acts on the server's statement of who is responsible for this room.
   *
   * Two of the three things it carries are acted on immediately. Inheriting a
   * pending flush means somebody left without committing, and the work is
   * sitting in the room right now — waiting until this peer also leaves would
   * be waiting for the same failure to happen again. And the contributors are
   * merged in because a peer who joins *after* everyone else has left has no
   * local record of them at all; the server's list is the only source.
   */
  private handleRole(documentId: string, role: RoomRole): void {
    if (role.contributors?.length) {
      // Keyed by address rather than by uid: these come from the server's own
      // record and carry no client id, and the address is what makes two
      // sightings of one person one contributor.
      this.recordContributors(
        documentId,
        role.contributors.map((person) => ({
          uid: `forge:${person.email.toLowerCase()}`,
          displayName: person.name,
          email: person.email,
        })),
      );
    }

    useRoomStore.getState().setFlushState(documentId, {
      isFlusher: role.flusher,
      noWriter: role.noWriter === true,
    });

    if (role.flusher && role.pending) {
      void this.flushInherited(documentId);
    }
  }

  /**
   * Commits a room somebody else left without committing.
   *
   * Subject to the same policy as any other automatic commit — a person who
   * turned automatic commits off does not want one because a co-author closed
   * their laptop — and reported back either way, so the room stops offering the
   * job to everyone who joins.
   */
  private async flushInherited(documentId: string): Promise<void> {
    const git = this.gitDocs.get(documentId);
    const entry = this.docs.get(documentId);
    if (!git || !entry || this.committing.has(documentId)) return;

    const work = this.commitIfPolicyAllows({
      git,
      doc: entry.doc,
      reason: 'empty',
      // Nobody else is going to do it: that is what inheriting means.
      peersRemaining: 0,
      idleMs: Date.now() - (this.lastChangeAt.get(documentId) ?? 0),
      coAuthors: this.coAuthorsFor(documentId),
      extraChanges: this.assetGatherer(documentId, git),
      onFlushed: () => this.providers.get(documentId)?.reportFlushed(),
    });

    this.committing.set(documentId, work.catch(() => undefined));
    try {
      await work;
    } finally {
      this.committing.delete(documentId);
    }
  }

  /** Notes a peer as a contributor to this session. Idempotent per person. */
  private recordContributors(
    documentId: string,
    peers: Array<Pick<PresenceData, 'uid' | 'displayName' | 'email'>>,
  ): void {
    let seen = this.contributors.get(documentId);
    for (const peer of peers) {
      // No address means no trailer. Git needs one, and inventing it would
      // attribute the work to somebody who does not exist.
      if (!peer.email) continue;
      if (!seen) {
        seen = new Map();
        this.contributors.set(documentId, seen);
      }
      seen.set(peer.uid, { name: peer.displayName || peer.email, email: peer.email });
    }
  }

  /**
   * Commits a bound document if the policy asks for it.
   *
   * `peersRemaining` is the number of people who will still be in the document
   * *after* this moment: the other peers plus ourselves while it is open, and
   * the other peers alone when it is closing. That distinction is the whole
   * difference between the two triggers — `on-empty` must fire as the last
   * person leaves, and must not fire on the autosave tick of someone who is
   * sitting there writing.
   */
  private async maybeCommitAutomatically(documentId: string, reason: 'idle' | 'empty'): Promise<void> {
    const git = this.gitDocs.get(documentId);
    const entry = this.docs.get(documentId);
    if (!git || !entry) return;

    // The autosave tick does not wait for the previous one. Two commits racing
    // the same branch would make the second conflict against a base the first
    // is in the middle of moving — recoverable, but it fills the history with
    // merges nobody asked for.
    if (this.committing.has(documentId)) return;

    const work = this.runAutomaticCommit(documentId, git, entry.doc, reason);
    this.committing.set(documentId, work.catch(() => undefined));
    try {
      await work;
    } finally {
      this.committing.delete(documentId);
    }
  }

  private async runAutomaticCommit(
    documentId: string,
    git: GitBackedDocument,
    doc: Y.Doc,
    reason: 'idle' | 'empty',
  ): Promise<void> {
    await this.commitIfPolicyAllows({
      git,
      doc,
      reason,
      // Still open, so the room keeps whoever is sitting here writing.
      peersRemaining: (this.providers.get(documentId)?.peers().length ?? 0) + 1,
      idleMs: Date.now() - (this.lastChangeAt.get(documentId) ?? 0),
      coAuthors: this.coAuthorsFor(documentId),
      extraChanges: this.assetGatherer(documentId, git),
      onFlushed: () => this.providers.get(documentId)?.reportFlushed(),
    });
  }

  /**
   * Takes everything it needs as arguments rather than looking it up.
   *
   * Teardown removes a document from the registry before its final commit runs,
   * so by then there is nothing left to look up — and that ordering is what
   * stops a document reopened mid-commit from being handed the entry that is on
   * its way out.
   */
  private async commitIfPolicyAllows(args: {
    git: GitBackedDocument;
    doc: Y.Doc;
    reason: 'idle' | 'empty';
    peersRemaining: number;
    idleMs: number;
    coAuthors: Array<{ name: string; email: string }>;
    extraChanges?: (finalText: string) => Promise<FileChange[]>;
    /** Tells the room the debt is settled, so it stops offering the job on. */
    onFlushed?: () => void;
  }): Promise<void> {
    const { git, doc, reason, peersRemaining, idleMs, coAuthors, extraChanges } = args;

    const allowed = shouldCommit(getSettings().versionControl?.commitPolicy ?? 'explicit', {
      requestedByUser: false,
      peersRemaining,
      idleMs,
      dirty: doc.getText("markdown").toString() !== git.base.text,
    });
    if (!allowed) return;

    try {
      const outcome = await git.commit({
        message: automaticCommitMessage(git.target.path, reason),
        coAuthors,
        extraChanges,
      });
      if (outcome.status === 'failed') {
        // Left owed on purpose. The room keeps offering the job to the next
        // writer who joins, which is the only thing that can still rescue work
        // this peer was unable to commit.
        console.error('[registry] Automatic commit failed:', outcome.error);
        return;
      }
      args.onFlushed?.();
    } catch (e) {
      console.error('[registry] Automatic commit failed:', e);
    }
  }

  async saveDocument(documentId: string): Promise<void> {
    const entry = this.docs.get(documentId);
    if (!entry) return;

    const { doc } = entry;
    const text = doc.getText("markdown").toString();
    try {
      this.lastSavedContent.set(documentId, text);
      await saveToLocalDb(doc, documentId);
      await syncDraftNodesToDb(doc, documentId);
      useDirtyDocsStore.getState().setDirty(documentId, false);
    } catch (e) {
      console.error("Failed to manually save document:", e);
    }

    // On explicit save only, never on autosave: a sweep right after every
    // keystroke pause would keep racing edits in progress. Unreferenced files
    // are moved to `.assets/trash`, and only once they are a day old.
    const filePath = doc.getMap("meta").get("file_path") as string | undefined;
    if (filePath) {
      const docDir = filePath.substring(0, filePath.lastIndexOf("/"));
      sweepLocalAssets(doc, docDir)
        .then(({ trashed }) => {
          if (trashed.length > 0) {
            console.info(`[assets] Moved ${trashed.length} unreferenced image(s) to .assets/trash`);
          }
        })
        .catch((e) => console.warn("[assets] Sweep failed:", e));
    }
  }

  getActive(): string[] {
    return Array.from(this.docs.keys());
  }
}

export const registry = new DocumentRegistry();
