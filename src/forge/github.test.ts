import { describe, expect, it } from 'vitest';
import { decodeBase64, fromGitHubRole, parseSsoChallenge, toGitHubRole, withCoAuthors } from './github';
import { FakeForge } from './fake';
import { ForgeConflictError, ForgeUserNotFoundError, type RepoPermission } from './types';

/**
 * The permission vocabulary, as a table.
 *
 * This is the mapping the plan calls the trap of this phase: GitHub uses three
 * different sets of words for one concept, and GitLab will use numbers. The
 * table is the whole point — one leak of `"push"` past this adapter and every
 * other provider has to start speaking GitHub.
 */
describe('permission mapping', () => {
  it('sends the word GitHub wants when setting a role', () => {
    const table: Array<[RepoPermission, string]> = [
      ['read', 'pull'],
      ['write', 'push'],
      ['admin', 'admin'],
    ];
    for (const [ours, theirs] of table) {
      expect(toGitHubRole(ours)).toBe(theirs);
    }
  });

  it('reads back every role GitHub returns', () => {
    const table: Array<[string, RepoPermission]> = [
      ['read', 'read'],
      ['pull', 'read'],
      ['triage', 'read'],
      ['write', 'write'],
      ['push', 'write'],
      ['maintain', 'write'],
      ['admin', 'admin'],
      ['ADMIN', 'admin'],
    ];
    for (const [theirs, ours] of table) {
      expect(fromGitHubRole(theirs)).toBe(ours);
    }
  });

  it('rounds an unknown role down, never up', () => {
    // A custom organisation role we have never heard of. Guessing upwards
    // offers somebody controls the API will refuse; guessing downwards only
    // hides a button they could have used.
    expect(fromGitHubRole('release-manager')).toBe('read');
    expect(fromGitHubRole(null)).toBe('read');
    expect(fromGitHubRole(undefined)).toBe('read');
  });

  it('round-trips our own vocabulary', () => {
    for (const permission of ['read', 'write', 'admin'] as RepoPermission[]) {
      expect(fromGitHubRole(toGitHubRole(permission))).toBe(permission);
    }
  });
});

describe('parseSsoChallenge', () => {
  it('recovers the organisation and the authorisation URL', () => {
    const result = parseSsoChallenge(
      'required; url=https://github.com/orgs/acme/sso?authorization_request=ABC123',
    );
    expect(result).toEqual({
      organization: 'acme',
      authorizeUrl: 'https://github.com/orgs/acme/sso?authorization_request=ABC123',
    });
  });

  it('ignores a header that is not a challenge', () => {
    // `partial-results` appears on responses that succeeded, and treating it
    // as a challenge would report an SSO problem where there is none.
    expect(parseSsoChallenge('partial-results; organizations=1')).toBeNull();
    expect(parseSsoChallenge(null)).toBeNull();
  });
});

describe('withCoAuthors', () => {
  it('leaves a message alone when there are no co-authors', () => {
    expect(withCoAuthors('Fix the thing')).toBe('Fix the thing');
  });

  it('appends trailers after a blank line, as git requires', () => {
    const result = withCoAuthors('Fix the thing', [{ name: 'Ada', email: 'ada@example.com' }]);
    expect(result).toBe('Fix the thing\n\nCo-authored-by: Ada <ada@example.com>\n');
  });

  it('keeps every distinct co-author', () => {
    const result = withCoAuthors('Write together', [
      { name: 'Ada', email: 'ada@example.com' },
      { name: 'Grace', email: 'grace@example.com' },
    ]);
    expect(result).toContain('Co-authored-by: Ada <ada@example.com>');
    expect(result).toContain('Co-authored-by: Grace <grace@example.com>');
  });

  it('does not repeat a co-author listed twice', () => {
    // A room that flushes repeatedly would otherwise accumulate duplicates.
    const result = withCoAuthors('Write together', [
      { name: 'Ada', email: 'ada@example.com' },
      { name: 'Ada', email: 'ada@example.com' },
    ]);
    expect(result.match(/Co-authored-by:/g)).toHaveLength(1);
  });

  it('does not re-add a trailer the message already carries', () => {
    const existing = 'Write together\n\nCo-authored-by: Ada <ada@example.com>\n';
    const result = withCoAuthors(existing, [{ name: 'Ada', email: 'ada@example.com' }]);
    expect(result.match(/Co-authored-by:/g)).toHaveLength(1);
  });
});

describe('decodeBase64', () => {
  it('decodes the line-wrapped base64 the contents API returns', () => {
    // GitHub wraps at 60 characters, so the whitespace must be tolerated.
    expect(decodeBase64('aGVsbG8g\nd29ybGQ=')).toBe('hello world');
  });

  it('returns empty for empty input', () => {
    expect(decodeBase64('')).toBe('');
    expect(decodeBase64('\n')).toBe('');
  });

  it('decodes UTF-8 rather than Latin-1', () => {
    // atob yields bytes; reading them as characters mangles anything non-ASCII.
    const encoded = btoa(String.fromCharCode(...new TextEncoder().encode('café — 日本語')));
    expect(decodeBase64(encoded)).toBe('café — 日本語');
  });
});

describe('FakeForge', () => {
  it('reads a seeded file', async () => {
    const forge = new FakeForge({ repo: 'acme/docs', files: { 'intro.md': '# Intro' } });
    const file = await forge.getFile('acme/docs', 'intro.md');
    expect(file?.text).toBe('# Intro');
  });

  it('resolves null for a file that is not there', async () => {
    const forge = new FakeForge({ repo: 'acme/docs' });
    expect(await forge.getFile('acme/docs', 'missing.md')).toBeNull();
  });

  it('commits a change and moves the branch', async () => {
    const forge = new FakeForge({ repo: 'acme/docs', files: { 'intro.md': 'old' } });
    const before = await forge.getRef('acme/docs', 'main');

    const result = await forge.commit('acme/docs', {
      branch: 'main',
      message: 'Update intro',
      changes: [{ path: 'intro.md', content: 'new' }],
    });

    expect(result.sha).not.toBe(before);
    expect((await forge.getFile('acme/docs', 'intro.md'))?.text).toBe('new');
    expect(await forge.getRef('acme/docs', 'main')).toBe(result.sha);
  });

  it('deletes a file when content is null', async () => {
    const forge = new FakeForge({ repo: 'acme/docs', files: { 'gone.md': 'x' } });
    await forge.commit('acme/docs', {
      branch: 'main',
      message: 'Remove',
      changes: [{ path: 'gone.md', content: null }],
    });
    expect(await forge.getFile('acme/docs', 'gone.md')).toBeNull();
  });

  it('commits several files as one commit', async () => {
    const forge = new FakeForge({ repo: 'acme/docs' });
    await forge.commit('acme/docs', {
      branch: 'main',
      message: 'Add two',
      changes: [
        { path: 'a.md', content: 'A' },
        { path: 'b.md', content: 'B' },
      ],
    });
    expect(forge.commits).toHaveLength(1);
    expect((await forge.getFile('acme/docs', 'a.md'))?.text).toBe('A');
    expect((await forge.getFile('acme/docs', 'b.md'))?.text).toBe('B');
  });

  it('accepts a commit whose expected head still matches', async () => {
    const forge = new FakeForge({ repo: 'acme/docs', files: { 'intro.md': 'old' } });
    const head = (await forge.getRef('acme/docs', 'main'))!;

    await expect(
      forge.commit('acme/docs', {
        branch: 'main',
        message: 'Update',
        changes: [{ path: 'intro.md', content: 'new' }],
        expectedHeadSha: head,
      }),
    ).resolves.toBeDefined();
  });

  it('refuses a commit when the branch moved underneath it', async () => {
    // The case the whole abstraction exists for: somebody else pushed between
    // our read and our write. It must be detectable, not a silent overwrite.
    const forge = new FakeForge({ repo: 'acme/docs', files: { 'intro.md': 'base' } });
    const staleHead = (await forge.getRef('acme/docs', 'main'))!;

    forge.advanceBranch('acme/docs', 'main', { 'intro.md': 'someone else wrote this' });

    await expect(
      forge.commit('acme/docs', {
        branch: 'main',
        message: 'Update',
        changes: [{ path: 'intro.md', content: 'my version' }],
        expectedHeadSha: staleHead,
      }),
    ).rejects.toBeInstanceOf(ForgeConflictError);

    // And the other writer's work is still there, unclobbered.
    expect((await forge.getFile('acme/docs', 'intro.md'))?.text).toBe('someone else wrote this');
  });

  it('reports the branch a file was read at, so a writer can detect movement', async () => {
    const forge = new FakeForge({ repo: 'acme/docs', files: { 'intro.md': 'base' } });
    const file = await forge.getFile('acme/docs', 'intro.md');
    expect(file?.commitSha).toBe(await forge.getRef('acme/docs', 'main'));
  });

  it('lists the tree, filtered by path prefix', async () => {
    const forge = new FakeForge({
      repo: 'acme/docs',
      files: { 'docs/a.md': 'A', 'docs/b.md': 'B', 'README.md': 'R' },
    });
    const entries = await forge.listTree('acme/docs', { path: 'docs' });
    expect(entries.map((entry) => entry.path).sort()).toEqual(['docs/a.md', 'docs/b.md']);
  });

  it('searches repositories by name', async () => {
    const forge = new FakeForge({ repo: 'acme/docs' });
    forge.addRepo('acme/website');
    expect((await forge.listRepos({ search: 'web' })).map((repo) => repo.fullName)).toEqual([
      'acme/website',
    ]);
  });
});

describe('FakeForge collaboration', () => {
  it('creates a repository with a branch already in it', async () => {
    // The state the port promises never to produce is an empty repository:
    // no default branch means no ref to read and nothing to seed a room from.
    const forge = new FakeForge();
    const repo = await forge.createRepo({ name: 'handbook', private: true });

    expect(repo.fullName).toBe('testuser/handbook');
    expect(repo.private).toBe(true);
    expect(await forge.getRef(repo.fullName, repo.defaultBranch)).toBeTruthy();
  });

  it('makes the creator an administrator, so they can invite', async () => {
    const forge = new FakeForge();
    const repo = await forge.createRepo({ name: 'handbook', private: false });
    expect(repo.permission).toBe('admin');
  });

  it('refuses a name that already exists', async () => {
    const forge = new FakeForge();
    await forge.createRepo({ name: 'handbook', private: false });
    await expect(forge.createRepo({ name: 'handbook', private: false })).rejects.toThrow(
      /already exists/,
    );
  });

  it('invites somebody who exists', async () => {
    const forge = new FakeForge({ repo: 'acme/docs' });
    const outcome = await forge.inviteCollaborator('acme/docs', 'ada', 'write');

    expect(outcome.status).toBe('invited');
    expect(await forge.listInvitations('acme/docs')).toHaveLength(1);
  });

  it('refuses an account that does not exist', async () => {
    // The single likeliest thing to go wrong, and the only one the person can
    // fix themselves — so it must be its own error, not a generic failure.
    const forge = new FakeForge({ repo: 'acme/docs' });
    await expect(
      forge.inviteCollaborator('acme/docs', 'nobody-at-all', 'write'),
    ).rejects.toBeInstanceOf(ForgeUserNotFoundError);
  });

  it('reports somebody who already has access rather than claiming to invite them', async () => {
    // GitHub answers 204 here, which is a success — reporting it as "invited"
    // leaves somebody waiting for a mail that was never sent.
    const forge = new FakeForge({ repo: 'acme/docs' });
    const outcome = await forge.inviteCollaborator('acme/docs', 'testuser', 'write');

    expect(outcome).toEqual({ status: 'already-collaborator', login: 'testuser' });
    expect(await forge.listInvitations('acme/docs')).toHaveLength(0);
  });

  it('does not send a second invitation to the same person', async () => {
    const forge = new FakeForge({ repo: 'acme/docs' });
    await forge.inviteCollaborator('acme/docs', 'ada', 'read');
    await forge.inviteCollaborator('acme/docs', 'ada', 'write');

    const invitations = await forge.listInvitations('acme/docs');
    expect(invitations).toHaveLength(1);
    expect(invitations[0].permission).toBe('write');
  });

  it('moves somebody from invited to having access when they accept', async () => {
    const forge = new FakeForge({ repo: 'acme/docs' });
    await forge.inviteCollaborator('acme/docs', 'ada', 'write');
    forge.acceptInvitation('ada');

    expect(await forge.listInvitations('acme/docs')).toHaveLength(0);
    expect((await forge.listCollaborators('acme/docs')).map((c) => c.login)).toContain('ada');
  });

  it('withdraws an invitation', async () => {
    const forge = new FakeForge({ repo: 'acme/docs' });
    const outcome = await forge.inviteCollaborator('acme/docs', 'ada', 'write');
    if (outcome.status !== 'invited') throw new Error('expected an invitation');

    await forge.cancelInvitation('acme/docs', outcome.invitation.id);
    expect(await forge.listInvitations('acme/docs')).toHaveLength(0);
  });

  it('removes a collaborator', async () => {
    const forge = new FakeForge({ repo: 'acme/docs' });
    await forge.inviteCollaborator('acme/docs', 'ada', 'write');
    forge.acceptInvitation('ada');

    await forge.removeCollaborator('acme/docs', 'ada');
    expect((await forge.listCollaborators('acme/docs')).map((c) => c.login)).not.toContain('ada');
  });

  it('searches accounts by handle and by name', async () => {
    const forge = new FakeForge({ repo: 'acme/docs' });
    expect((await forge.searchUsers('ada')).map((u) => u.login)).toEqual(['ada']);
    expect((await forge.searchUsers('Hopper')).map((u) => u.login)).toEqual(['grace']);
  });

  it('returns nothing for an empty query rather than everybody', async () => {
    const forge = new FakeForge({ repo: 'acme/docs' });
    expect(await forge.searchUsers('   ')).toEqual([]);
  });
});
