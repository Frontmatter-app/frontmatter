/**
 * The roster for the open document's repository.
 *
 * Gathers the three sources the panel merges — the repository's collaborators,
 * its outstanding invitations, and who is in the room right now — and keeps
 * them in step. The merge itself is in `roster.ts` as a pure function; this
 * hook is only the fetching, the staleness guards, and the writes.
 *
 * **Refreshed on a new face, not on a timer alone.** The moment that matters is
 * somebody accepting an invitation, and the first observable sign of it is
 * usually that person appearing in the room. Polling hard enough to catch it
 * promptly would spend the account's rate limit on nothing for hours; watching
 * presence catches the case that matters immediately, and a slow poll covers
 * an acceptance by somebody who has not opened the document yet.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { registry } from '../yjs/DocumentRegistry';
import { resolveDocumentBinding, type DocumentBinding } from './documentBinding';
import { resolveRepositoryContext } from './workspaceRepository';
import { isConnected } from './tokenStore';
import { forgeFor } from './useForgeConnection';
import { mergeRoster, type RosterEntry, type RosterPeer } from './roster';
import type { ForgePort } from './ports';
import type { Collaborator, Invitation, InviteOutcome, Repo, RepoPermission } from './types';

/** Slow, because presence is what actually catches an acceptance. */
const ROSTER_POLL_MS = 30_000;

export type CollaboratorsReadiness =
  | 'resolving'
  | 'disconnected'
  | 'unsupported-provider'
  | 'unbound'
  | 'failed'
  | 'ready';

export interface CollaboratorsState {
  readiness: CollaboratorsReadiness;
  binding: DocumentBinding | null;
  repo: Repo | null;
  roster: RosterEntry[];
  /** Whether the signed-in account may invite and remove people. */
  canManage: boolean;
  error: string | null;
  refresh: () => void;
  invite: (login: string, permission: RepoPermission) => Promise<InviteOutcome>;
  remove: (entry: RosterEntry) => Promise<void>;
  searchUsers: ForgePort['searchUsers'];
}

export function useCollaborators(options: {
  workspacePath: string | null;
  documentId: string | null;
  filePath: string | null | undefined;
  /** False while the panel is collapsed, so nothing is fetched unseen. */
  active: boolean;
}): CollaboratorsState {
  const { workspacePath, documentId, filePath, active } = options;

  const [readiness, setReadiness] = useState<CollaboratorsReadiness>('resolving');
  const [binding, setBinding] = useState<DocumentBinding | null>(null);
  const [repo, setRepo] = useState<Repo | null>(null);
  const [collaborators, setCollaborators] = useState<Collaborator[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [peers, setPeers] = useState<RosterPeer[]>([]);
  const [selfLogin, setSelfLogin] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const forgeRef = useRef<ForgePort | null>(null);
  const repoNameRef = useRef<string | null>(null);
  const generation = useRef(0);

  const refresh = useCallback(() => setReloadToken((n) => n + 1), []);

  useEffect(() => {
    if (!active || !documentId) return;

    const mine = ++generation.current;
    const stale = () => generation.current !== mine;

    void (async () => {
      setReadiness('resolving');
      setError(null);

      if (!(await isConnected('github'))) {
        if (stale()) return;
        setReadiness('disconnected');
        return;
      }

      const repository = await resolveRepositoryContext(workspacePath);
      if (stale()) return;

      const resolved = resolveDocumentBinding(repository, filePath);
      setBinding(resolved);
      if (resolved.status === 'unbound') {
        setReadiness('unbound');
        return;
      }

      let forge: ForgePort;
      try {
        forge = forgeFor(resolved.forge.kind);
      } catch {
        setReadiness('unsupported-provider');
        return;
      }
      forgeRef.current = forge;
      repoNameRef.current = resolved.target.repo;

      try {
        // Invitations are readable only by an administrator, so a collaborator
        // with write access gets a 403 for that one call. Their roster is still
        // worth showing, so the three are settled independently rather than
        // failing together.
        const [account, repository_, roster, pending] = await Promise.all([
          forge.getAccount().catch(() => null),
          forge.getRepo(resolved.target.repo),
          forge.listCollaborators(resolved.target.repo).catch(() => [] as Collaborator[]),
          forge.listInvitations(resolved.target.repo).catch(() => [] as Invitation[]),
        ]);
        if (stale()) return;

        setSelfLogin(account?.login ?? null);
        setRepo(repository_);
        setCollaborators(roster);
        setInvitations(pending);
        setReadiness('ready');
      } catch (cause) {
        if (stale()) return;
        setError(cause instanceof Error ? cause.message : 'Could not read the collaborators.');
        setReadiness('failed');
      }
    })();

    return () => { generation.current++; };
  }, [active, workspacePath, documentId, filePath, reloadToken]);

  // Live presence. Polled for the provider because joining a room needs a
  // permission lookup and a grant, so it appears some time after the document
  // opens — the same reason the collaboration bar waits for it.
  useEffect(() => {
    if (!active || !documentId) {
      setPeers([]);
      return;
    }

    let cancelled = false;
    let unsubscribe: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const attach = () => {
      if (cancelled) return;
      const provider = registry.getProvider(documentId);
      if (!provider) {
        timer = setTimeout(attach, 1000);
        return;
      }
      unsubscribe = provider.onPresence((list) =>
        setPeers(
          list.map((peer) => ({
            uid: peer.uid,
            login: peer.login,
            displayName: peer.displayName,
            avatarUrl: peer.photoURL,
            color: peer.color,
          })),
        ),
      );
    };
    attach();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      unsubscribe?.();
    };
  }, [active, documentId]);

  const roster = useMemo(
    () => mergeRoster({ collaborators, invitations, peers, selfLogin }),
    [collaborators, invitations, peers, selfLogin],
  );

  // Somebody in the room that the roster does not list is either an acceptance
  // we have not seen yet or a forged claim. Re-reading settles it, and settles
  // it at the moment the question arises.
  const unverifiedSignature = roster
    .filter((entry) => entry.unverified && entry.login)
    .map((entry) => entry.login)
    .sort()
    .join(',');

  useEffect(() => {
    if (readiness !== 'ready' || !unverifiedSignature) return;
    const timer = setTimeout(refresh, 1500);
    return () => clearTimeout(timer);
  }, [readiness, unverifiedSignature, refresh]);

  useEffect(() => {
    if (!active || readiness !== 'ready') return;
    const timer = setInterval(refresh, ROSTER_POLL_MS);
    return () => clearInterval(timer);
  }, [active, readiness, refresh]);

  const invite = useCallback(
    async (login: string, permission: RepoPermission) => {
      const forge = forgeRef.current;
      const fullName = repoNameRef.current;
      if (!forge || !fullName) throw new Error('No repository is bound to this document.');

      const outcome = await forge.inviteCollaborator(fullName, login.trim(), permission);
      refresh();
      return outcome;
    },
    [refresh],
  );

  const remove = useCallback(
    async (entry: RosterEntry) => {
      const forge = forgeRef.current;
      const fullName = repoNameRef.current;
      if (!forge || !fullName) throw new Error('No repository is bound to this document.');

      // An invitation nobody has accepted is withdrawn, not removed: there is
      // no collaborator yet, and the collaborator endpoint would succeed while
      // leaving the invitation outstanding.
      if (entry.state === 'invited' && entry.invitationId) {
        await forge.cancelInvitation(fullName, entry.invitationId);
      } else {
        await forge.removeCollaborator(fullName, entry.login);
      }
      refresh();
    },
    [refresh],
  );

  const searchUsers = useCallback<ForgePort['searchUsers']>(async (query, searchOptions) => {
    const forge = forgeRef.current;
    if (!forge) return [];
    // A search that fails must not break the field somebody is typing into —
    // an exact handle is still invitable without it.
    return forge.searchUsers(query, searchOptions).catch(() => []);
  }, []);

  return {
    readiness,
    binding,
    repo,
    roster,
    // The one gate on every owner affordance. Replaces the old `isAdmin`,
    // which asked a team table that no longer exists.
    canManage: repo?.permission === 'admin',
    error,
    refresh,
    invite,
    remove,
    searchUsers,
  };
}
