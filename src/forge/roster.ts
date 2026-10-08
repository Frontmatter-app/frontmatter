/**
 * Who is on this document, in one list.
 *
 * Three separate facts arrive from three places and describe overlapping sets
 * of people: awareness says who is *in the room right now*, `listCollaborators`
 * says who *may open it*, and `listInvitations` says who *has been asked*.
 * Merging them is the whole substance of the collaborators panel, so it is done
 * here as a pure function over plain data rather than inside a component where
 * it could only be tested by rendering one.
 *
 * The ordering of the three states is deliberate. "Editing now" is the answer
 * to the question somebody actually has when they open this panel; access and
 * invitations are the administrative view, and go below it.
 *
 * **A live peer who is not on the roster is shown, badged.** They are not
 * dropped. Two things produce that state and both need to be visible: an
 * ordinary lag, where somebody accepted an invitation seconds ago and the
 * roster is a cache; and a forged claim, where somebody asserted access they do
 * not have. Hiding the row would hide the second one — the badge is the only
 * place a forged claim ever becomes visible to a human.
 */
import type { Collaborator, Invitation, RepoPermission } from './types';

export type RosterState = 'editing' | 'access' | 'invited';

/**
 * A peer as the room knows them.
 *
 * Deliberately not `PresenceData`: this module should not depend on the
 * transport, and the fields it needs are a small subset.
 */
export interface RosterPeer {
  uid: string;
  /** The provider handle this peer joined under, when they published one. */
  login: string | null;
  displayName: string;
  avatarUrl: string | null;
  color: string | null;
}

export interface RosterEntry {
  /** Stable across refreshes, so React does not remount a row per poll. */
  key: string;
  /** Empty only for a live peer who published no provider identity. */
  login: string;
  displayName: string;
  avatarUrl: string | null;
  /**
   * What the repository grants them. Null when only presence knows them, which
   * is exactly the case the badge reports.
   */
  permission: RepoPermission | null;
  state: RosterState;
  isSelf: boolean;
  /** In the room, but on neither the collaborator list nor the invitations. */
  unverified: boolean;
  color: string | null;
  /** Set for an invitation, so it can be withdrawn. */
  invitationId?: string;
}

export interface RosterInput {
  collaborators: Collaborator[];
  invitations: Invitation[];
  peers: RosterPeer[];
  /** The signed-in account's provider handle, when it is known. */
  selfLogin: string | null;
}

/** Provider handles are case-insensitive; two rows for `Ada` and `ada` are one person. */
function normalize(login: string | null | undefined): string {
  return (login ?? '').trim().toLowerCase();
}

const STATE_RANK: Record<RosterState, number> = { editing: 0, access: 1, invited: 2 };

export function mergeRoster(input: RosterInput): RosterEntry[] {
  const { collaborators, invitations, peers, selfLogin } = input;
  const self = normalize(selfLogin);

  // Peers are keyed by login where they published one. A peer without one
  // cannot be matched to a roster row at all, so they stay their own entry —
  // correct, and visibly unverified.
  const peersByLogin = new Map<string, RosterPeer>();
  const anonymousPeers: RosterPeer[] = [];
  for (const peer of peers) {
    const key = normalize(peer.login);
    if (key) peersByLogin.set(key, peer);
    else anonymousPeers.push(peer);
  }

  const entries: RosterEntry[] = [];
  const claimed = new Set<string>();

  for (const collaborator of collaborators) {
    const key = normalize(collaborator.login);
    claimed.add(key);
    const peer = peersByLogin.get(key);

    entries.push({
      key: `collaborator:${key}`,
      login: collaborator.login,
      // The roster carries no display name, so a peer's own is better than the
      // handle — but only while they are here to have published one.
      displayName: peer?.displayName || collaborator.login,
      avatarUrl: collaborator.avatarUrl ?? peer?.avatarUrl ?? null,
      permission: collaborator.permission,
      state: peer || key === self ? 'editing' : 'access',
      isSelf: key === self,
      unverified: false,
      color: peer?.color ?? null,
    });
  }

  for (const invitation of invitations) {
    const key = normalize(invitation.login);
    if (claimed.has(key)) continue; // Accepted since the invitation was listed.
    claimed.add(key);

    entries.push({
      key: `invitation:${invitation.id}`,
      login: invitation.login,
      displayName: invitation.login,
      avatarUrl: invitation.avatarUrl,
      permission: invitation.permission,
      state: 'invited',
      isSelf: key === self,
      unverified: false,
      color: null,
      invitationId: invitation.id,
    });
  }

  // Whoever is left is in the room without the repository listing them.
  for (const [key, peer] of peersByLogin) {
    if (claimed.has(key)) continue;
    entries.push({
      key: `peer:${peer.uid}`,
      login: peer.login ?? '',
      displayName: peer.displayName,
      avatarUrl: peer.avatarUrl,
      permission: null,
      state: 'editing',
      isSelf: key === self,
      unverified: true,
      color: peer.color,
    });
  }

  for (const peer of anonymousPeers) {
    entries.push({
      key: `peer:${peer.uid}`,
      login: '',
      displayName: peer.displayName,
      avatarUrl: peer.avatarUrl,
      permission: null,
      state: 'editing',
      isSelf: false,
      unverified: true,
      color: peer.color,
    });
  }

  return entries.sort((a, b) => {
    if (STATE_RANK[a.state] !== STATE_RANK[b.state]) {
      return STATE_RANK[a.state] - STATE_RANK[b.state];
    }
    if (a.isSelf !== b.isSelf) return a.isSelf ? -1 : 1;
    return a.displayName.localeCompare(b.displayName);
  });
}

/**
 * Why this person cannot be removed, or null when they can be.
 *
 * Both cases are recoverable only by somebody else, which is what makes them
 * worth refusing here rather than letting the provider accept them. Removing
 * yourself succeeds at GitHub and locks you out of the document you are
 * currently typing into; removing the last administrator succeeds and leaves a
 * repository nobody can administer, including to undo it.
 */
export function removalBlocker(
  entry: RosterEntry,
  roster: RosterEntry[],
): string | null {
  if (entry.isSelf) {
    return 'You cannot remove your own access. Ask another administrator.';
  }

  if (entry.permission === 'admin') {
    const admins = roster.filter(
      (candidate) => candidate.permission === 'admin' && candidate.state !== 'invited',
    );
    if (admins.length <= 1) {
      return `${entry.displayName} is the only administrator. Promote somebody else first.`;
    }
  }

  return null;
}

/** How many people are actually in the document right now. */
export function editingCount(roster: RosterEntry[]): number {
  return roster.filter((entry) => entry.state === 'editing').length;
}
