/**
 * GitLab, behind `ForgePort`.
 *
 * The payoff for the abstraction, and the test of whether it was worth having:
 * **no server change was needed for this**. Room coordinates already carry
 * `provider` and `host`, grants are already provider-agnostic, and the roster,
 * invitation and commit UIs already speak `RepoPermission` rather than any
 * provider's vocabulary. All that was missing was this file.
 *
 * Three places GitLab differs from GitHub enough to be worth stating:
 *
 *  - **Projects are addressed by a URL-encoded path.** `acme/docs` becomes
 *    `acme%2Fdocs` in every path segment. Forgetting it does not 404 cleanly —
 *    it routes to a different endpoint entirely.
 *  - **Permissions are numbers.** Access levels run 10 (guest) to 50 (owner),
 *    and a project reports both a project-level and a group-level membership;
 *    the effective level is the higher. Like GitHub's `push`/`pull`, the
 *    numbers stay inside this file.
 *  - **Commits are one call.** The Commits API takes a list of file actions and
 *    creates a single commit, so the four-step Git Data dance GitHub needs has
 *    no counterpart here. Conflict detection is `start_sha`, which GitLab
 *    rejects the write against rather than silently overwriting.
 */
import type { ForgePort, TokenProvider } from './ports';
// Trailer formatting and base64 are git's and the web's, not any provider's,
// so both adapters share one implementation rather than drifting apart.
import { decodeBase64, withCoAuthors } from './github';
import {
  ForgeAuthError,
  ForgeConflictError,
  ForgeRateLimitError,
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

const API = 'https://gitlab.com/api/v4';

/**
 * GitLab's access levels, and ours.
 *
 * The counterpart of `toGitHubRole` / `fromGitHubRole`, and the same rule: the
 * numbers do not leave this file. Reporter (20) cannot push, so it is `read`;
 * maintainer (40) can administer members, so it is `admin`.
 */
export function toGitLabAccessLevel(permission: RepoPermission): number {
  switch (permission) {
    case 'admin':
      return 40; // Maintainer
    case 'write':
      return 30; // Developer
    default:
      return 20; // Reporter
  }
}

export function fromGitLabAccessLevel(level: number | null | undefined): RepoPermission {
  if (typeof level !== 'number') return 'read';
  if (level >= 40) return 'admin';
  if (level >= 30) return 'write';
  // Guest (10) and Reporter (20). An unknown level rounds *down*, for the same
  // reason as everywhere else: showing somebody a control the API will refuse
  // is worse than hiding one they could have used.
  return 'read';
}

/** `acme/docs` → `acme%2Fdocs`. Required in every project path segment. */
function projectId(fullName: string): string {
  return encodeURIComponent(fullName);
}

export class GitLabForge implements ForgePort {
  readonly kind = 'gitlab' as const;

  constructor(
    private readonly tokens: TokenProvider,
    private readonly api: string = API,
  ) {}

  private async request<T>(
    path: string,
    init: RequestInit & { missing?: 'null' | 'throw' } = {},
  ): Promise<T> {
    const token = await this.tokens.getToken();
    if (!token) throw new ForgeAuthError('Connect a GitLab account first.');

    const response = await fetch(`${this.api}${path}`, {
      ...init,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
    });

    if (response.status === 401) throw new ForgeAuthError();

    if (response.status === 429) {
      const reset = response.headers.get('ratelimit-reset');
      throw new ForgeRateLimitError(reset ? new Date(Number(reset) * 1000) : null);
    }

    if (response.status === 403) {
      throw new ForgeAuthError('Your GitLab token does not permit that.');
    }

    if (response.status === 404) {
      if (init.missing === 'throw') {
        const detail = await response.json().catch(() => null);
        throw new Error(
          (detail as { message?: string } | null)?.message ?? 'GitLab could not find that.',
        );
      }
      return null as T;
    }

    if (!response.ok) {
      const detail = await response.json().catch(() => null);
      const raw = detail as { message?: unknown; error?: unknown } | null;
      throw new Error(
        (typeof raw?.message === 'string' ? raw.message : undefined) ??
          (typeof raw?.error === 'string' ? raw.error : undefined) ??
          `GitLab request failed (${response.status}).`,
      );
    }

    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }

  async getAccount(): Promise<ForgeAccount | null> {
    try {
      const raw = await this.request<any>('/user');
      if (!raw) return null;
      return {
        kind: 'gitlab',
        id: String(raw.id),
        login: raw.username,
        name: raw.name ?? null,
        email: raw.email ?? null,
        avatarUrl: raw.avatar_url ?? null,
      };
    } catch (error) {
      if (error instanceof ForgeAuthError) return null;
      throw error;
    }
  }

  async listRepos(options: { search?: string; limit?: number } = {}): Promise<Repo[]> {
    const limit = Math.min(options.limit ?? 100, 100);
    const search = options.search ? `&search=${encodeURIComponent(options.search)}` : '';
    const raw = await this.request<any[]>(
      `/projects?membership=true&order_by=last_activity_at&per_page=${limit}${search}`,
    );
    return (raw ?? []).map(toRepo);
  }

  async getRepo(fullName: string): Promise<Repo | null> {
    const raw = await this.request<any>(`/projects/${projectId(fullName)}`);
    return raw ? toRepo(raw) : null;
  }

  async listBranches(fullName: string): Promise<Branch[]> {
    const raw = await this.request<any[]>(
      `/projects/${projectId(fullName)}/repository/branches?per_page=100`,
    );
    return (raw ?? []).map((branch) => ({
      name: branch.name,
      sha: branch.commit?.id ?? '',
      protected: Boolean(branch.protected),
    }));
  }

  async getRef(fullName: string, branch: string): Promise<string | null> {
    const raw = await this.request<any>(
      `/projects/${projectId(fullName)}/repository/branches/${encodeURIComponent(branch)}`,
    );
    return raw?.commit?.id ?? null;
  }

  async listTree(
    fullName: string,
    options: { branch?: string; path?: string; recursive?: boolean } = {},
  ): Promise<TreeEntry[]> {
    const parameters = new URLSearchParams({ per_page: '100' });
    if (options.branch) parameters.set('ref', options.branch);
    if (options.path) parameters.set('path', options.path.replace(/^\/+|\/+$/g, ''));
    if (options.recursive) parameters.set('recursive', 'true');

    const raw = await this.request<any[]>(
      `/projects/${projectId(fullName)}/repository/tree?${parameters}`,
    );
    return (raw ?? []).map((entry) => ({
      path: entry.path,
      type: entry.type === 'tree' ? ('directory' as const) : ('file' as const),
      sha: entry.id,
    }));
  }

  async getFile(fullName: string, path: string, branch?: string): Promise<FileContent | null> {
    const ref = branch ?? (await this.defaultBranch(fullName));
    const raw = await this.request<any>(
      `/projects/${projectId(fullName)}/repository/files/${encodeURIComponent(path)}?ref=${encodeURIComponent(ref)}`,
    );
    if (!raw) return null;

    const commitSha = await this.getRef(fullName, ref);
    return {
      path,
      text: decodeBase64(raw.content ?? ''),
      sha: raw.blob_id,
      commitSha: commitSha ?? raw.last_commit_id ?? '',
    };
  }

  async commit(fullName: string, request: CommitRequest): Promise<CommitResult> {
    const head = await this.getRef(fullName, request.branch);
    if (!head) throw new Error(`Branch "${request.branch}" does not exist in ${fullName}.`);

    if (request.expectedHeadSha && head !== request.expectedHeadSha) {
      throw new ForgeConflictError(request.branch, request.expectedHeadSha, head);
    }

    // Which action a path needs depends on whether it is already there, and
    // GitLab rejects `create` for an existing file and `update` for an absent
    // one. Asked per file rather than assumed, because getting it wrong fails
    // the whole commit rather than the one file.
    const actions = await Promise.all(
      request.changes.map(async (change) => {
        if (change.content === null) {
          return { action: 'delete', file_path: change.path };
        }
        const existing = await this.request<any>(
          `/projects/${projectId(fullName)}/repository/files/${encodeURIComponent(change.path)}?ref=${encodeURIComponent(request.branch)}`,
        );
        return {
          action: existing ? 'update' : 'create',
          file_path: change.path,
          content: change.content,
          encoding: change.encoding === 'base64' ? 'base64' : 'text',
        };
      }),
    );

    let raw: any;
    try {
      raw = await this.request<any>(`/projects/${projectId(fullName)}/repository/commits`, {
        method: 'POST',
        body: JSON.stringify({
          branch: request.branch,
          commit_message: withCoAuthors(request.message, request.coAuthors),
          actions,
          // GitLab refuses the write if the branch has moved past this, which
          // is what makes a losing writer a detectable conflict rather than a
          // silent overwrite.
          start_sha: request.expectedHeadSha ?? head,
          start_branch: request.branch,
        }),
      });
    } catch (error) {
      const current = await this.getRef(fullName, request.branch).catch(() => null);
      if (current && current !== head) {
        throw new ForgeConflictError(request.branch, head, current);
      }
      throw error;
    }

    return {
      sha: raw.id,
      url: raw.web_url ?? `https://gitlab.com/${fullName}/-/commit/${raw.id}`,
    };
  }

  async listCollaborators(fullName: string): Promise<Collaborator[]> {
    // `members/all` includes people who reach the project through a parent
    // group. Listing only direct members would show an empty roster for every
    // project owned by an organisation, which is most of them.
    const raw = await this.request<any[]>(
      `/projects/${projectId(fullName)}/members/all?per_page=100`,
    );
    return (raw ?? []).map((member) => ({
      login: member.username,
      id: String(member.id),
      permission: fromGitLabAccessLevel(member.access_level),
      avatarUrl: member.avatar_url ?? null,
    }));
  }

  async createRepo(request: CreateRepoRequest): Promise<Repo> {
    const namespace = request.owner
      ? (await this.namespaceIdFor(request.owner)) ?? undefined
      : undefined;

    const raw = await this.request<any>('/projects', {
      method: 'POST',
      missing: 'throw',
      body: JSON.stringify({
        name: request.name,
        path: request.name,
        description: request.description ?? undefined,
        visibility: request.private ? 'private' : 'public',
        namespace_id: namespace,
        // See `ForgePort.createRepo`: a project with no commit has no default
        // branch, and everything downstream reads one.
        initialize_with_readme: true,
      }),
    });

    if (!raw) throw new Error(`GitLab did not create ${request.name}.`);
    return toRepo(raw);
  }

  async listOrganizations(): Promise<ForgeOrganization[]> {
    const raw = await this.request<any[]>('/groups?min_access_level=30&per_page=100');
    return (raw ?? []).map((group) => ({
      login: group.full_path,
      name: group.name ?? null,
      avatarUrl: group.avatar_url ?? null,
    }));
  }

  async inviteCollaborator(
    fullName: string,
    login: string,
    permission: RepoPermission,
  ): Promise<InviteOutcome> {
    // GitLab's members endpoint takes a numeric user id, not a username, so
    // the handle has to be resolved first — and this is where a mistyped one
    // is caught.
    const users = await this.request<any[]>(`/users?username=${encodeURIComponent(login)}`);
    const user = users?.[0];
    if (!user) throw new ForgeUserNotFoundError(login);

    const existing = await this.request<any>(
      `/projects/${projectId(fullName)}/members/${user.id}`,
    );
    if (existing) return { status: 'already-collaborator', login };

    const raw = await this.request<any>(`/projects/${projectId(fullName)}/members`, {
      method: 'POST',
      body: JSON.stringify({
        user_id: user.id,
        access_level: toGitLabAccessLevel(permission),
      }),
    });

    // GitLab adds a member immediately rather than sending an invitation they
    // must accept, so this is reported honestly as access rather than as an
    // invitation somebody is waiting on.
    return {
      status: 'invited',
      invitation: {
        id: String(raw?.id ?? user.id),
        login,
        userId: String(user.id),
        avatarUrl: user.avatar_url ?? null,
        permission,
        createdAt: new Date().toISOString(),
        url: null,
      },
    };
  }

  async listInvitations(fullName: string): Promise<Invitation[]> {
    const raw = await this.request<any[]>(
      `/projects/${projectId(fullName)}/invitations?per_page=100`,
    );
    return (raw ?? []).map((invitation) => ({
      id: String(invitation.invite_email ?? invitation.id),
      login: invitation.invite_email ?? '',
      userId: null,
      avatarUrl: null,
      permission: fromGitLabAccessLevel(invitation.access_level),
      createdAt: invitation.created_at ?? new Date().toISOString(),
      url: null,
    }));
  }

  async cancelInvitation(fullName: string, invitationId: string): Promise<void> {
    await this.request<void>(
      `/projects/${projectId(fullName)}/invitations/${encodeURIComponent(invitationId)}`,
      { method: 'DELETE' },
    );
  }

  async removeCollaborator(fullName: string, login: string): Promise<void> {
    const users = await this.request<any[]>(`/users?username=${encodeURIComponent(login)}`);
    const user = users?.[0];
    if (!user) return;

    await this.request<void>(`/projects/${projectId(fullName)}/members/${user.id}`, {
      method: 'DELETE',
    });
  }

  async searchUsers(query: string, options: { limit?: number } = {}): Promise<ForgeUser[]> {
    const trimmed = query.trim();
    if (!trimmed) return [];

    const raw = await this.request<any[]>(
      `/users?search=${encodeURIComponent(trimmed)}&per_page=${Math.min(options.limit ?? 8, 30)}`,
    );
    return (raw ?? []).map((user) => ({
      login: user.username,
      id: String(user.id),
      name: user.name ?? null,
      avatarUrl: user.avatar_url ?? null,
    }));
  }

  private async namespaceIdFor(path: string): Promise<number | null> {
    const raw = await this.request<any>(`/namespaces/${encodeURIComponent(path)}`);
    return raw?.id ?? null;
  }

  private async defaultBranch(fullName: string): Promise<string> {
    const repo = await this.getRepo(fullName);
    return repo?.defaultBranch ?? 'main';
  }
}

function toRepo(raw: any): Repo {
  // A project reports the caller's own membership and the membership they
  // inherit from a parent group. The effective permission is the higher of the
  // two; reading only the project level shows a group owner as a reader.
  const project = raw.permissions?.project_access?.access_level ?? 0;
  const group = raw.permissions?.group_access?.access_level ?? 0;

  return {
    id: String(raw.id),
    fullName: raw.path_with_namespace,
    owner: raw.namespace?.full_path ?? String(raw.path_with_namespace ?? '').split('/')[0],
    name: raw.path,
    defaultBranch: raw.default_branch ?? 'main',
    private: raw.visibility !== 'public',
    description: raw.description ?? null,
    cloneUrl: raw.http_url_to_repo,
    permission: fromGitLabAccessLevel(Math.max(project, group)),
    updatedAt: raw.last_activity_at ?? new Date(0).toISOString(),
  };
}

