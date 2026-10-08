/**
 * Merging presence, collaborators and invitations.
 *
 * The cases worth pinning are the disagreements between the three sources —
 * anything they agree on is trivial. In particular: somebody in the room that
 * the roster does not list must survive the merge, because that row is the only
 * place a forged access claim is ever visible to a person.
 */
import { describe, expect, it } from 'vitest';
import { editingCount, mergeRoster, removalBlocker, type RosterPeer } from './roster';
import type { Collaborator, Invitation } from './types';

function collaborator(login: string, permission: Collaborator['permission']): Collaborator {
  return { login, id: `id-${login}`, permission, avatarUrl: null };
}

function invitation(login: string, id = `inv-${login}`): Invitation {
  return {
    id,
    login,
    userId: `id-${login}`,
    avatarUrl: null,
    permission: 'write',
    createdAt: '2026-01-01T00:00:00Z',
    url: null,
  };
}

function peer(login: string | null, uid = `uid-${login}`): RosterPeer {
  return { uid, login, displayName: login ?? 'Co-author', avatarUrl: null, color: '#abc' };
}

describe('mergeRoster', () => {
  it('marks a collaborator who is present as editing, and one who is not as having access', () => {
    const roster = mergeRoster({
      collaborators: [collaborator('ada', 'write'), collaborator('grace', 'read')],
      invitations: [],
      peers: [peer('ada')],
      selfLogin: null,
    });

    expect(roster.map((entry) => [entry.login, entry.state])).toEqual([
      ['ada', 'editing'],
      ['grace', 'access'],
    ]);
  });

  it('counts the signed-in account as editing even without a presence record', () => {
    // Awareness reports other people, never yourself, so the self row would
    // otherwise sit under "has access" while they are actively typing.
    const roster = mergeRoster({
      collaborators: [collaborator('ada', 'admin')],
      invitations: [],
      peers: [],
      selfLogin: 'ada',
    });

    expect(roster[0].state).toBe('editing');
    expect(roster[0].isSelf).toBe(true);
  });

  it('keeps a live peer the roster does not list, and badges them', () => {
    // The visible symptom of a forged claim. Dropping the row is what would
    // make one invisible.
    const roster = mergeRoster({
      collaborators: [collaborator('ada', 'write')],
      invitations: [],
      peers: [peer('mallory')],
      selfLogin: 'ada',
    });

    const stranger = roster.find((entry) => entry.login === 'mallory');
    expect(stranger).toBeDefined();
    expect(stranger?.unverified).toBe(true);
    expect(stranger?.permission).toBeNull();
  });

  it('does not badge a collaborator the roster does list', () => {
    const roster = mergeRoster({
      collaborators: [collaborator('ada', 'write')],
      invitations: [],
      peers: [peer('ada')],
      selfLogin: null,
    });
    expect(roster[0].unverified).toBe(false);
  });

  it('keeps a peer who published no handle at all', () => {
    const roster = mergeRoster({
      collaborators: [],
      invitations: [],
      peers: [peer(null, 'uid-anon')],
      selfLogin: null,
    });

    expect(roster).toHaveLength(1);
    expect(roster[0].unverified).toBe(true);
    expect(roster[0].login).toBe('');
  });

  it('matches handles case-insensitively', () => {
    // GitHub handles are case-insensitive, so `Ada` and `ada` are one person —
    // matching by exact string would draw them as two rows, one of them badged
    // as an unverified stranger.
    const roster = mergeRoster({
      collaborators: [collaborator('Ada', 'write')],
      invitations: [],
      peers: [peer('ada')],
      selfLogin: null,
    });

    expect(roster).toHaveLength(1);
    expect(roster[0].state).toBe('editing');
    expect(roster[0].unverified).toBe(false);
  });

  it('drops an invitation for somebody who has already accepted it', () => {
    // The two lists are fetched separately, so an acceptance between the calls
    // legitimately appears in both. Showing both would offer "withdraw" for an
    // invitation that no longer exists.
    const roster = mergeRoster({
      collaborators: [collaborator('ada', 'write')],
      invitations: [invitation('ada')],
      peers: [],
      selfLogin: null,
    });

    expect(roster).toHaveLength(1);
    expect(roster[0].state).toBe('access');
  });

  it('orders editing, then access, then invited', () => {
    const roster = mergeRoster({
      collaborators: [collaborator('zoe', 'read'), collaborator('ada', 'write')],
      invitations: [invitation('bob')],
      peers: [peer('ada')],
      selfLogin: null,
    });

    expect(roster.map((entry) => entry.state)).toEqual(['editing', 'access', 'invited']);
  });

  it('carries a present peer through to the row that is drawn', () => {
    const roster = mergeRoster({
      collaborators: [collaborator('ada', 'write')],
      invitations: [],
      peers: [{ ...peer('ada'), displayName: 'Ada Lovelace', color: '#ff0000' }],
      selfLogin: null,
    });

    expect(roster[0].displayName).toBe('Ada Lovelace');
    expect(roster[0].color).toBe('#ff0000');
  });

  it('falls back to the handle when nobody is there to supply a name', () => {
    const roster = mergeRoster({
      collaborators: [collaborator('grace', 'read')],
      invitations: [],
      peers: [],
      selfLogin: null,
    });
    expect(roster[0].displayName).toBe('grace');
  });
});

describe('editingCount', () => {
  it('counts only the people actually in the document', () => {
    const roster = mergeRoster({
      collaborators: [collaborator('ada', 'write'), collaborator('grace', 'read')],
      invitations: [invitation('bob')],
      peers: [peer('ada')],
      selfLogin: null,
    });
    expect(editingCount(roster)).toBe(1);
  });
});

describe('removalBlocker', () => {
  const roster = mergeRoster({
    collaborators: [
      collaborator('ada', 'admin'),
      collaborator('grace', 'write'),
      collaborator('lin', 'read'),
    ],
    invitations: [],
    peers: [],
    selfLogin: 'ada',
  });

  const entryFor = (login: string) => roster.find((entry) => entry.login === login)!;

  it('allows removing an ordinary collaborator', () => {
    expect(removalBlocker(entryFor('grace'), roster)).toBeNull();
  });

  it('refuses to remove yourself', () => {
    // GitHub accepts this and it locks you out of the document you are
    // currently typing into, recoverable only by somebody else.
    expect(removalBlocker(entryFor('ada'), roster)).toMatch(/your own access/i);
  });

  it('refuses to remove the only administrator', () => {
    const soleAdmin = mergeRoster({
      collaborators: [collaborator('ada', 'admin'), collaborator('grace', 'write')],
      invitations: [],
      peers: [],
      selfLogin: 'grace',
    });
    expect(removalBlocker(soleAdmin.find((e) => e.login === 'ada')!, soleAdmin)).toMatch(
      /only administrator/i,
    );
  });

  it('allows removing an administrator when another one remains', () => {
    const twoAdmins = mergeRoster({
      collaborators: [collaborator('ada', 'admin'), collaborator('grace', 'admin')],
      invitations: [],
      peers: [],
      selfLogin: 'grace',
    });
    expect(removalBlocker(twoAdmins.find((e) => e.login === 'ada')!, twoAdmins)).toBeNull();
  });

  it('does not count an invited administrator as cover for the last one', () => {
    // An invitation that has not been accepted grants nothing yet. Counting it
    // would allow removing the only real administrator on the strength of
    // somebody who may never click accept.
    const pending = mergeRoster({
      collaborators: [collaborator('ada', 'admin'), collaborator('grace', 'write')],
      invitations: [{ ...invitation('bob'), permission: 'admin' as const }],
      peers: [],
      selfLogin: 'grace',
    });
    expect(removalBlocker(pending.find((e) => e.login === 'ada')!, pending)).toMatch(
      /only administrator/i,
    );
  });
});
