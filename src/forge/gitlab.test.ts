/**
 * GitLab's permission vocabulary.
 *
 * The counterpart of the GitHub mapping table, and the reason the abstraction
 * was worth having: GitLab speaks in numbers, GitHub in words, and neither
 * reaches a component. If this table is wrong the failure is quiet — somebody
 * is shown a control the API will refuse, or denied one they had.
 */
import { describe, expect, it } from 'vitest';
import { fromGitLabAccessLevel, toGitLabAccessLevel } from './gitlab';
import type { RepoPermission } from './types';

describe('GitLab access levels', () => {
  it('sends the level GitLab wants when setting a role', () => {
    const table: Array<[RepoPermission, number]> = [
      ['read', 20],
      ['write', 30],
      ['admin', 40],
    ];
    for (const [ours, theirs] of table) {
      expect(toGitLabAccessLevel(ours)).toBe(theirs);
    }
  });

  it('reads back every level GitLab returns', () => {
    const table: Array<[number, RepoPermission]> = [
      [0, 'read'], // No access
      [5, 'read'], // Minimal access
      [10, 'read'], // Guest
      [20, 'read'], // Reporter — cannot push
      [30, 'write'], // Developer
      [40, 'admin'], // Maintainer
      [50, 'admin'], // Owner
    ];
    for (const [theirs, ours] of table) {
      expect(fromGitLabAccessLevel(theirs)).toBe(ours);
    }
  });

  it('rounds an unknown level down, never up', () => {
    // The same rule as the GitHub adapter: guessing upwards offers somebody
    // controls the API will refuse.
    expect(fromGitLabAccessLevel(null)).toBe('read');
    expect(fromGitLabAccessLevel(undefined)).toBe('read');
    expect(fromGitLabAccessLevel(25)).toBe('read');
  });

  it('round-trips our own vocabulary', () => {
    for (const permission of ['read', 'write', 'admin'] as RepoPermission[]) {
      expect(fromGitLabAccessLevel(toGitLabAccessLevel(permission))).toBe(permission);
    }
  });

  it('treats a level above owner as admin rather than unknown', () => {
    // Self-hosted GitLab can define levels beyond 50; more access is still
    // access, and this is the one direction where rounding up is correct
    // because the number is already above the highest thing we model.
    expect(fromGitLabAccessLevel(60)).toBe('admin');
  });
});
