/**
 * The collaborators panel's states.
 *
 * As with the commit section, what is worth testing is not the happy path but
 * the several ways this goes wrong — a mistyped username, an organisation
 * demanding SSO, somebody who already has access, and the two removals that
 * succeed at the provider while leaving a repository nobody can administer.
 * Each has to produce a sentence somebody can act on.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const isConnected = vi.fn(async () => true);
const openBrowserUrl = vi.fn(async (_name: string, _args: unknown) => undefined);
const getProvider = vi.fn<(id: string) => unknown>(() => null);

vi.mock('./tokenStore', () => ({ isConnected: (...args: any[]) => isConnected(...(args as [])) }));
vi.mock('../yjs/DocumentRegistry', () => ({
  registry: { getProvider: (...args: any[]) => getProvider(...(args as [any])) },
}));
vi.mock('../filesystem/tauriCommands', () => ({
  invoke: (name: string, args: any) => openBrowserUrl(name, args),
}));

const repoRoot = vi.fn(async () => '/repo' as string | null);
const remoteUrl = vi.fn(async () => 'https://github.com/acme/docs.git');
const currentBranch = vi.fn(async () => 'main');

vi.mock('../git/gitCommands', () => ({
  getRepoRoot: () => repoRoot(),
  getRemoteUrl: () => remoteUrl(),
  getCurrentBranch: () => currentBranch(),
}));

let forge: FakeForge;
vi.mock('./useForgeConnection', () => ({ forgeFor: () => forge }));

import { FakeForge } from './fake';
import { CollaboratorsPanel } from './CollaboratorsPanel';
import { forgetRepositoryContext } from './workspaceRepository';
import { ForgeSsoError, ForgeUserNotFoundError } from './types';

/** A peer in the room, as the registry would report one. */
function presenting(peers: Array<{ uid: string; login: string | null; displayName: string }>) {
  getProvider.mockReturnValue({
    onPresence: (callback: (list: any[]) => void) => {
      callback(
        peers.map((peer) => ({
          ...peer,
          clientId: 1,
          email: null,
          photoURL: null,
          cursor: null,
          color: '#abcdef',
        })),
      );
      return () => {};
    },
  });
}

function renderPanel() {
  return render(
    <CollaboratorsPanel
      workspacePath="/repo"
      documentId="doc-1"
      filePath="/repo/notes/today.md"
      active
    />,
  );
}

beforeEach(() => {
  // `clearAllMocks` forgets calls but keeps implementations, so a
  // `mockResolvedValue` in one test would otherwise answer every test after
  // it — which reads as those tests being broken by unrelated code.
  vi.clearAllMocks();
  isConnected.mockResolvedValue(true);
  repoRoot.mockResolvedValue('/repo');
  remoteUrl.mockResolvedValue('https://github.com/acme/docs.git');
  currentBranch.mockResolvedValue('main');

  // The repository lookup is cached across callers, so without this each test
  // would be answered with the previous test's repository.
  forgetRepositoryContext();
  getProvider.mockReturnValue(null);

  forge = new FakeForge({ repo: 'acme/docs', files: { 'notes/today.md': '# Today' } });
});

/** Makes the signed-in account an administrator of the seeded repository. */
async function asAdministrator() {
  (await forge.getRepo('acme/docs'))!.permission = 'admin';
}

describe('CollaboratorsPanel', () => {
  it('lists who has access', async () => {
    forge.collaborators = [
      { login: 'testuser', id: '1', permission: 'admin', avatarUrl: null },
      { login: 'grace', id: '3', permission: 'read', avatarUrl: null },
    ];

    renderPanel();

    expect(await screen.findByText('grace')).toBeTruthy();
    expect(screen.getByText('Has access')).toBeTruthy();
    expect(screen.getByText('Can read')).toBeTruthy();
  });

  it('separates who is editing now from who merely has access', async () => {
    forge.collaborators = [
      { login: 'testuser', id: '1', permission: 'admin', avatarUrl: null },
      { login: 'grace', id: '3', permission: 'read', avatarUrl: null },
    ];
    presenting([{ uid: 'u-grace', login: 'grace', displayName: 'Grace Hopper' }]);

    renderPanel();

    expect(await screen.findByText('Editing now')).toBeTruthy();
    expect(screen.getByText('Grace Hopper')).toBeTruthy();
  });

  it('shows a live peer the roster does not list, badged rather than dropped', async () => {
    // The only place a forged access claim ever becomes visible to a person.
    presenting([{ uid: 'u-mallory', login: 'mallory', displayName: 'mallory' }]);

    renderPanel();

    expect(await screen.findByText('mallory')).toBeTruthy();
    expect(screen.getByText('Access unverified')).toBeTruthy();
  });

  it('offers no invite field to somebody who does not administer the repository', async () => {
    // Seeded permission is `write`, so the owner affordances stay away — and
    // say why, rather than leaving a blank that reads as a bug.
    renderPanel();

    expect(
      await screen.findByText(/Only an administrator of acme\/docs can invite/),
    ).toBeTruthy();
    expect(screen.queryByText('Invite')).toBeNull();
  });

  it('invites somebody and says the invitation is pending', async () => {
    await asAdministrator();
    renderPanel();

    const field = await screen.findByLabelText('Invite by username');
    fireEvent.change(field, { target: { value: 'ada' } });
    fireEvent.click(screen.getByText('Invite'));

    expect(await screen.findByText(/Invited ada\./)).toBeTruthy();
    await waitFor(() => expect(screen.getByText('Invited')).toBeTruthy());
  });

  it('does not claim to have invited somebody who already has access', async () => {
    // GitHub answers this with a 204, which is a success. Reporting it as an
    // invitation leaves somebody waiting for a mail that was never sent.
    await asAdministrator();
    renderPanel();

    const field = await screen.findByLabelText('Invite by username');
    fireEvent.change(field, { target: { value: 'testuser' } });
    fireEvent.click(screen.getByText('Invite'));

    expect(await screen.findByText(/can already reach this repository/)).toBeTruthy();
  });

  it('names a mistyped username as the problem', async () => {
    await asAdministrator();
    renderPanel();

    const field = await screen.findByLabelText('Invite by username');
    fireEvent.change(field, { target: { value: 'nobody-at-all' } });
    fireEvent.click(screen.getByText('Invite'));

    expect(await screen.findByText(/no GitHub account called "nobody-at-all"/)).toBeTruthy();
  });

  it('turns an SSO refusal into a link rather than "forbidden"', async () => {
    await asAdministrator();
    vi.spyOn(forge, 'inviteCollaborator').mockRejectedValue(
      new ForgeSsoError('acme', 'https://github.com/orgs/acme/sso?authorization_request=ABC'),
    );

    renderPanel();

    const field = await screen.findByLabelText('Invite by username');
    fireEvent.change(field, { target: { value: 'ada' } });
    fireEvent.click(screen.getByText('Invite'));

    expect(await screen.findByText(/acme requires single sign-on/)).toBeTruthy();

    fireEvent.click(screen.getByText('Authorise'));
    await waitFor(() =>
      expect(openBrowserUrl).toHaveBeenCalledWith('open_browser_url', {
        url: 'https://github.com/orgs/acme/sso?authorization_request=ABC',
      }),
    );
  });

  it('removes a collaborator', async () => {
    await asAdministrator();
    forge.collaborators = [
      { login: 'testuser', id: '1', permission: 'admin', avatarUrl: null },
      { login: 'grace', id: '3', permission: 'write', avatarUrl: null },
    ];

    renderPanel();

    await screen.findByText('grace');
    // Scoped to grace's row: the self row carries a Remove button too, disabled.
    const graceRow = screen.getByText('grace').closest('li')!;
    fireEvent.click(graceRow.querySelector('button')!);

    await waitFor(() => expect(screen.queryByText('grace')).toBeNull());
  });

  it('withdraws an invitation rather than removing a collaborator who does not exist yet', async () => {
    await asAdministrator();
    await forge.inviteCollaborator('acme/docs', 'ada', 'write');
    const remove = vi.spyOn(forge, 'removeCollaborator');

    renderPanel();

    await screen.findByText('ada');
    fireEvent.click(screen.getByText('Withdraw'));

    await waitFor(() => expect(screen.queryByText('ada')).toBeNull());
    expect(remove).not.toHaveBeenCalled();
  });

  it('will not let you remove your own access', async () => {
    await asAdministrator();
    forge.collaborators = [
      { login: 'testuser', id: '1', permission: 'admin', avatarUrl: null },
      { login: 'grace', id: '3', permission: 'admin', avatarUrl: null },
    ];

    renderPanel();

    await screen.findByText(/testuser/);
    const buttons = screen.getAllByText('Remove') as HTMLButtonElement[];
    // The self row sorts first within its section.
    expect(buttons[0].disabled).toBe(true);
    expect(buttons[0].title).toMatch(/your own access/i);
  });

  it('will not let you remove the last administrator', async () => {
    await asAdministrator();
    forge.account = { ...forge.account!, login: 'grace', id: '3' };
    forge.collaborators = [
      { login: 'ada', id: '2', permission: 'admin', avatarUrl: null },
      { login: 'grace', id: '3', permission: 'write', avatarUrl: null },
    ];

    renderPanel();

    await screen.findByText('ada');
    const adaRow = screen.getByText('ada').closest('li')!;
    const remove = adaRow.querySelector('button') as HTMLButtonElement;
    expect(remove.disabled).toBe(true);
    expect(remove.title).toMatch(/only administrator/i);
  });

  it('says so when no provider is connected', async () => {
    isConnected.mockResolvedValue(false);
    renderPanel();
    expect(await screen.findByText(/Connect a git provider/)).toBeTruthy();
  });

  it('stays out of the way for a document with no repository', async () => {
    repoRoot.mockResolvedValue(null);
    const { container } = renderPanel();
    await waitFor(() => expect(container.querySelector('.collaborators')).toBeNull());
  });

  it('explains a detached HEAD rather than showing an empty list', async () => {
    currentBranch.mockResolvedValue('HEAD');
    renderPanel();
    expect(await screen.findByText(/detached HEAD/)).toBeTruthy();
  });

  it('does not break the invite field when user search fails', async () => {
    // An exact handle is still invitable without search, so a failing search
    // must not take the field down with it.
    await asAdministrator();
    vi.spyOn(forge, 'searchUsers').mockRejectedValue(new Error('search is down'));

    renderPanel();

    const field = await screen.findByLabelText('Invite by username');
    fireEvent.change(field, { target: { value: 'ada' } });

    fireEvent.click(screen.getByText('Invite'));
    expect(await screen.findByText(/Invited ada\./)).toBeTruthy();
  });

  it('still shows the roster when invitations cannot be read', async () => {
    // Only an administrator may list invitations; a writer gets a 403 for that
    // one call and their roster is still worth showing.
    vi.spyOn(forge, 'listInvitations').mockRejectedValue(new ForgeUserNotFoundError('x'));
    forge.collaborators = [{ login: 'grace', id: '3', permission: 'read', avatarUrl: null }];

    renderPanel();

    expect(await screen.findByText('grace')).toBeTruthy();
  });
});
