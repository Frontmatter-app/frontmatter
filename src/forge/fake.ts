/**
 * In-memory forge, for tests.
 *
 * The second implementation every port is required to have. It models the one
 * behaviour that matters most and is hardest to exercise against a real
 * provider: **a branch moving under a writer.** `advanceBranch` simulates
 * somebody else pushing, so reconciliation can be tested deterministically
 * rather than by racing two network clients.
 */
import type { ForgePort } from './ports';
import {
  ForgeConflictError,
  ForgeUserNotFoundError,
  type Branch,
  type Collaborator,
  type CommitRequest,
  type CommitResult,
  type CreateRepoRequest,
  type FileContent,
  type ForgeAccount,
  type ForgeOrganization,
  type ForgeUser,
  type Invitation,
  type InviteOutcome,
  type Repo,
  type RepoPermission,
  type TreeEntry,
} from './types';

interface FakeBranch {
  sha: string;
  files: Map<string, string>;
}

export class FakeForge implements ForgePort {
  readonly kind = 'github' as const;

  account: ForgeAccount | null = {
    kind: 'github',
    id: '1',
    login: 'testuser',
    name: 'Test User',
    email: 'test@example.com',
    avatarUrl: null,
  };

  collaborators: Collaborator[] = [
    { login: 'testuser', id: '1', permission: 'admin', avatarUrl: null },
  ];

  /**
   * Accounts this fake provider knows about.
   *
   * `searchUsers` and `inviteCollaborator` both read it, so a test that invites
   * somebody who does not exist gets the same refusal a real provider would
   * give rather than quietly succeeding.
   */
  users: ForgeUser[] = [
    { login: 'testuser', id: '1', name: 'Test User', avatarUrl: null },
    { login: 'ada', id: '2', name: 'Ada Lovelace', avatarUrl: null },
    { login: 'grace', id: '3', name: 'Grace Hopper', avatarUrl: null },
  ];

  invitations: Invitation[] = [];

  organizations: ForgeOrganization[] = [];

  readonly commits: Array<{ repo: string; request: CommitRequest; sha: string }> = [];

  private repos = new Map<string, Repo>();
  private branches = new Map<string, Map<string, FakeBranch>>();
  private counter = 0;

  constructor(seed: { repo: string; branch?: string; files?: Record<string, string> } | null = null) {
    if (seed) {
      this.addRepo(seed.repo, seed.branch ?? 'main', seed.files ?? {});
    }
  }

  addRepo(fullName: string, branch = 'main', files: Record<string, string> = {}): void {
    const [owner, name] = fullName.split('/');
    this.repos.set(fullName, {
      id: String(++this.counter),
      fullName,
      owner,
      name,
      defaultBranch: branch,
      private: false,
      description: null,
      cloneUrl: `https://github.com/${fullName}.git`,
      permission: 'write',
      updatedAt: new Date().toISOString(),
    });
    this.branches.set(
      fullName,
      new Map([[branch, { sha: this.nextSha(), files: new Map(Object.entries(files)) }]]),
    );
  }

  /** Simulates someone else pushing to the branch. */
  advanceBranch(fullName: string, branch: string, files: Record<string, string>): string {
    const target = this.branchOf(fullName, branch);
    for (const [path, content] of Object.entries(files)) target.files.set(path, content);
    target.sha = this.nextSha();
    return target.sha;
  }

  private nextSha(): string {
    return `sha${String(++this.counter).padStart(38, '0')}`;
  }

  private branchOf(fullName: string, branch: string): FakeBranch {
    const found = this.branches.get(fullName)?.get(branch);
    if (!found) throw new Error(`unknown branch ${fullName}@${branch}`);
    return found;
  }

  async getAccount(): Promise<ForgeAccount | null> {
    return this.account;
  }

  async listRepos(options: { search?: string } = {}): Promise<Repo[]> {
    const all = [...this.repos.values()];
    if (!options.search) return all;
    const needle = options.search.toLowerCase();
    return all.filter((repo) => repo.fullName.toLowerCase().includes(needle));
  }

  async getRepo(fullName: string): Promise<Repo | null> {
    return this.repos.get(fullName) ?? null;
  }

  async listBranches(fullName: string): Promise<Branch[]> {
    const branches = this.branches.get(fullName);
    if (!branches) return [];
    return [...branches.entries()].map(([name, data]) => ({
      name,
      sha: data.sha,
      protected: false,
    }));
  }

  async getRef(fullName: string, branch: string): Promise<string | null> {
    return this.branches.get(fullName)?.get(branch)?.sha ?? null;
  }

  async listTree(
    fullName: string,
    options: { branch?: string; path?: string } = {},
  ): Promise<TreeEntry[]> {
    const repo = this.repos.get(fullName);
    if (!repo) return [];
    const target = this.branchOf(fullName, options.branch ?? repo.defaultBranch);
    const prefix = options.path ? options.path.replace(/^\/+|\/+$/g, '') + '/' : '';
    return [...target.files.keys()]
      .filter((path) => (prefix ? path.startsWith(prefix) : true))
      .map((path) => ({ path, type: 'file' as const, sha: `blob-${path}` }));
  }

  async getFile(fullName: string, path: string, branch?: string): Promise<FileContent | null> {
    const repo = this.repos.get(fullName);
    if (!repo) return null;
    const target = this.branchOf(fullName, branch ?? repo.defaultBranch);
    const text = target.files.get(path);
    if (text === undefined) return null;
    return { path, text, sha: `blob-${path}`, commitSha: target.sha };
  }

  async commit(fullName: string, request: CommitRequest): Promise<CommitResult> {
    const target = this.branchOf(fullName, request.branch);

    if (request.expectedHeadSha && target.sha !== request.expectedHeadSha) {
      throw new ForgeConflictError(request.branch, request.expectedHeadSha, target.sha);
    }

    for (const change of request.changes) {
      if (change.content === null) {
        target.files.delete(change.path);
        continue;
      }
      // Decoded on the way in, exactly as the provider does. A fake that stored
      // the base64 verbatim would let a caller commit an image as `utf-8` — a
      // file full of base64 text that no viewer can open — and still pass.
      target.files.set(
        change.path,
        change.encoding === 'base64' ? atob(change.content) : change.content,
      );
    }
    target.sha = this.nextSha();
    this.commits.push({ repo: fullName, request, sha: target.sha });
    return { sha: target.sha, url: `https://example.test/${fullName}/commit/${target.sha}` };
  }

  // Copied, not handed out. A real adapter parses a fresh array per response,
  // so a caller that treats the identity of the result as meaningful — React's
  // `useMemo`, for one — behaves the same against both. Returning the internal
  // array instead makes a mutation invisible to anything comparing references.
  async listCollaborators(_fullName: string): Promise<Collaborator[]> {
    return [...this.collaborators];
  }

  async createRepo(request: CreateRepoRequest): Promise<Repo> {
    const fullName = `${request.owner ?? this.account?.login ?? 'testuser'}/${request.name}`;
    if (this.repos.has(fullName)) {
      throw new Error(`${fullName} already exists.`);
    }

    // Populated, exactly as the real adapter does it — a fake that hands back
    // a branchless repository would let a caller pass here and fail in
    // production against the one state the port promises never to produce.
    this.addRepo(fullName, 'main', { 'README.md': `# ${request.name}\n` });

    const created = this.repos.get(fullName)!;
    created.private = request.private;
    created.description = request.description ?? null;
    created.permission = 'admin';
    return created;
  }

  async listOrganizations(): Promise<ForgeOrganization[]> {
    return [...this.organizations];
  }

  async inviteCollaborator(
    _fullName: string,
    login: string,
    permission: RepoPermission,
  ): Promise<InviteOutcome> {
    const user = this.users.find((candidate) => candidate.login === login);
    if (!user) throw new ForgeUserNotFoundError(login);

    if (this.collaborators.some((collaborator) => collaborator.login === login)) {
      return { status: 'already-collaborator', login };
    }

    const existing = this.invitations.find((invitation) => invitation.login === login);
    if (existing) {
      existing.permission = permission;
      return { status: 'invited', invitation: existing };
    }

    const invitation: Invitation = {
      id: String(++this.counter),
      login,
      userId: user.id,
      avatarUrl: user.avatarUrl,
      permission,
      createdAt: new Date().toISOString(),
      url: `https://example.test/invitations/${login}`,
    };
    this.invitations.push(invitation);
    return { status: 'invited', invitation };
  }

  async listInvitations(_fullName: string): Promise<Invitation[]> {
    return [...this.invitations];
  }

  async cancelInvitation(_fullName: string, invitationId: string): Promise<void> {
    this.invitations = this.invitations.filter((invitation) => invitation.id !== invitationId);
  }

  async removeCollaborator(_fullName: string, login: string): Promise<void> {
    this.collaborators = this.collaborators.filter(
      (collaborator) => collaborator.login !== login,
    );
  }

  async searchUsers(query: string, options: { limit?: number } = {}): Promise<ForgeUser[]> {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    return this.users
      .filter(
        (user) =>
          user.login.toLowerCase().includes(needle) ||
          (user.name ?? '').toLowerCase().includes(needle),
      )
      .slice(0, options.limit ?? 8);
  }

  /** Simulates the invitee clicking accept, which no API call of ours can do. */
  acceptInvitation(login: string): void {
    const invitation = this.invitations.find((candidate) => candidate.login === login);
    if (!invitation) throw new Error(`no invitation for ${login}`);
    this.invitations = this.invitations.filter((candidate) => candidate.login !== login);
    this.collaborators = [
      ...this.collaborators,
      {
        login,
        id: invitation.userId ?? login,
        permission: invitation.permission,
        avatarUrl: invitation.avatarUrl,
      },
    ];
  }
}
