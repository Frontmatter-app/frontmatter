/**
 * GitHub, behind `ForgePort`.
 *
 * Commits are built with the Git Data API — blob, tree, commit, then a ref
 * update — rather than the Contents API. Contents writes one file per call,
 * which for a multi-file change means several commits and no way to make them
 * atomic. The four-call dance produces exactly one commit containing
 * everything, and the ref update is where a concurrent writer is detected.
 */
import type { ForgePort, TokenProvider } from './ports';
import { forgeFetch } from './forgeHttp';
import { isConnected } from './tokenStore';
import {
  ForgeAuthError,
  ForgeConflictError,
  ForgeRateLimitError,
  ForgeSsoError,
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

const API = 'https://api.github.com';

/**
 * GitHub's permission words, and ours.
 *
 * GitHub says three different things depending on which endpoint you ask. The
 * repository object carries a `permissions` object of booleans; the
 * collaborators endpoint says `pull`/`push`/`admin` when *writing* a role and
 * `read`/`write`/`triage`/`maintain`/`admin` when reading one back; invitations
 * use the second set. GitLab, later, will use numeric levels 10–50.
 *
 * All three mappings live here and nowhere else. `RepoPermission` — read,
 * write, admin — is the only vocabulary that crosses this file's boundary: the
 * moment `"push"` reaches a component, every other provider has to start
 * speaking GitHub.
 *
 * The two middle roles map downwards on purpose. `triage` cannot push, so it is
 * `read`; `maintain` can push but not administer, so it is `write`. Rounding
 * either one up would show somebody controls they will be refused.
 */
function permissionOf(raw: Record<string, boolean> | undefined): RepoPermission {
  if (raw?.admin) return 'admin';
  if (raw?.push) return 'write';
  return 'read';
}

/** The word GitHub wants when a role is being *set*. */
export function toGitHubRole(permission: RepoPermission): 'pull' | 'push' | 'admin' {
  switch (permission) {
    case 'admin':
      return 'admin';
    case 'write':
      return 'push';
    default:
      return 'pull';
  }
}

/** The word GitHub gives back when a role is being *read*. */
export function fromGitHubRole(role: string | null | undefined): RepoPermission {
  switch ((role ?? '').toLowerCase()) {
    case 'admin':
      return 'admin';
    case 'write':
    case 'push':
    case 'maintain':
      return 'write';
    default:
      // Includes `read`, `pull`, `triage`, and any custom organisation role we
      // have never heard of. An unknown role must land on the least authority,
      // never the most: guessing upwards means offering somebody a button the
      // API will refuse.
      return 'read';
  }
}

export class GitHubForge implements ForgePort {
  readonly kind = 'github' as const;

  constructor(private readonly tokens: TokenProvider) {}

  private async request<T>(
    path: string,
    init: RequestInit & { rawPath?: boolean; missing?: 'null' | 'throw' } = {},
  ): Promise<T> {
    if (!(await isConnected('github'))) throw new ForgeAuthError('Connect a GitHub account first.');

    const response = await forgeFetch('github', init.rawPath ? path : `${API}${path}`, {
      ...init,
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
    });

    if (response.status === 401) throw new ForgeAuthError();

    // 403 is three different things — forbidden, rate limited, and an
    // organisation demanding SSO — and only the headers tell them apart.
    // Collapsing them produces a very misleading error message: two of the
    // three are things the user can fix in a minute, and "forbidden" sends
    // them to an administrator instead.
    if (response.status === 403 || response.status === 429) {
      const sso = parseSsoChallenge(response.headers.get('x-github-sso'));
      if (sso) throw new ForgeSsoError(sso.organization, sso.authorizeUrl);

      const remaining = response.headers.get('x-ratelimit-remaining');
      if (remaining === '0') {
        const reset = response.headers.get('x-ratelimit-reset');
        throw new ForgeRateLimitError(reset ? new Date(Number(reset) * 1000) : null);
      }
      throw new ForgeAuthError('Your GitHub token does not permit that.');
    }

    // 404 answers two different questions. For a read it means "not there",
    // which every caller here treats as an ordinary null. For a write against
    // a named account it means that account does not exist, and swallowing it
    // would report success for an invitation that was never sent.
    if (response.status === 404) {
      if (init.missing === 'throw') {
        const detail = await response.json().catch(() => null);
        throw new Error(
          (detail as { message?: string } | null)?.message ?? 'GitHub could not find that.',
        );
      }
      return null as T;
    }

    if (!response.ok) {
      const detail = await response.json().catch(() => null);
      throw new Error(
        (detail as { message?: string } | null)?.message ??
          `GitHub request failed (${response.status}).`,
      );
    }

    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }

  async getAccount(): Promise<ForgeAccount | null> {
    try {
      const raw = await this.request<{
        id: number;
        login: string;
        name: string | null;
        email: string | null;
        avatar_url: string | null;
      } | null>('/user');
      if (!raw) return null;
      return {
        kind: 'github',
        id: String(raw.id),
        login: raw.login,
        name: raw.name,
        email: raw.email,
        avatarUrl: raw.avatar_url,
      };
    } catch (error) {
      if (error instanceof ForgeAuthError) return null;
      throw error;
    }
  }

  async listRepos(options: { search?: string; limit?: number } = {}): Promise<Repo[]> {
    const limit = options.limit ?? 100;
    const raw = await this.request<any[]>(
      `/user/repos?per_page=${Math.min(limit, 100)}&sort=updated&affiliation=owner,collaborator,organization_member`,
    );
    const repos = (raw ?? []).map(toRepo);
    if (!options.search) return repos;
    const needle = options.search.toLowerCase();
    return repos.filter((repo) => repo.fullName.toLowerCase().includes(needle));
  }

  async getRepo(fullName: string): Promise<Repo | null> {
    const raw = await this.request<any>(`/repos/${fullName}`);
    return raw ? toRepo(raw) : null;
  }

  async listBranches(fullName: string): Promise<Branch[]> {
    const raw = await this.request<any[]>(`/repos/${fullName}/branches?per_page=100`);
    return (raw ?? []).map((branch) => ({
      name: branch.name,
      sha: branch.commit.sha,
      protected: Boolean(branch.protected),
    }));
  }

  async getRef(fullName: string, branch: string): Promise<string | null> {
    const raw = await this.request<any>(`/repos/${fullName}/git/ref/heads/${encodeURIComponent(branch)}`);
    return raw?.object?.sha ?? null;
  }

  async listTree(
    fullName: string,
    options: { branch?: string; path?: string; recursive?: boolean } = {},
  ): Promise<TreeEntry[]> {
    const branch = options.branch ?? (await this.defaultBranch(fullName));
    const sha = await this.getRef(fullName, branch);
    if (!sha) return [];

    const raw = await this.request<any>(
      `/repos/${fullName}/git/trees/${sha}${options.recursive ? '?recursive=1' : ''}`,
    );
    if (!raw) return [];

    // GitHub caps a recursive tree at 100k entries or 7MB and sets `truncated`.
    // Callers must not read an absent path as "the file does not exist".
    if (raw.truncated) {
      console.warn(`[forge] tree for ${fullName} was truncated by GitHub; listing is incomplete`);
    }

    const prefix = options.path ? options.path.replace(/^\/+|\/+$/g, '') + '/' : '';
    return (raw.tree ?? [])
      .filter((entry: any) => (prefix ? entry.path.startsWith(prefix) : true))
      .map((entry: any) => ({
        path: entry.path,
        type: entry.type === 'tree' ? ('directory' as const) : ('file' as const),
        sha: entry.sha,
        size: entry.size,
      }));
  }

  async getFile(fullName: string, path: string, branch?: string): Promise<FileContent | null> {
    const ref = branch ?? (await this.defaultBranch(fullName));
    const commitSha = await this.getRef(fullName, ref);
    if (!commitSha) return null;

    const raw = await this.request<any>(
      `/repos/${fullName}/contents/${encodeURI(path)}?ref=${encodeURIComponent(ref)}`,
    );
    if (!raw || Array.isArray(raw) || raw.type !== 'file') return null;

    return {
      path,
      text: decodeBase64(raw.content ?? ''),
      sha: raw.sha,
      commitSha,
    };
  }

  async commit(fullName: string, request: CommitRequest): Promise<CommitResult> {
    const head = await this.getRef(fullName, request.branch);
    if (!head) throw new Error(`Branch "${request.branch}" does not exist in ${fullName}.`);

    // Detect a moved ref before doing any work, so a losing writer spends one
    // request rather than four.
    if (request.expectedHeadSha && head !== request.expectedHeadSha) {
      throw new ForgeConflictError(request.branch, request.expectedHeadSha, head);
    }

    const baseCommit = await this.request<any>(`/repos/${fullName}/git/commits/${head}`);
    const baseTreeSha = baseCommit.tree.sha;

    // A blob per changed file. Deletions are a null sha in the tree entry,
    // which is how the Git Data API expresses "remove this path".
    const treeEntries = await Promise.all(
      request.changes.map(async (change) => {
        if (change.content === null) {
          return { path: change.path, mode: '100644', type: 'blob', sha: null };
        }
        const blob = await this.request<any>(`/repos/${fullName}/git/blobs`, {
          method: 'POST',
          body: JSON.stringify({
            content: change.content,
            // Passed through rather than assumed. An image committed as
            // `utf-8` succeeds and produces a file containing base64 text.
            encoding: change.encoding ?? 'utf-8',
          }),
        });
        return { path: change.path, mode: '100644', type: 'blob', sha: blob.sha };
      }),
    );

    const tree = await this.request<any>(`/repos/${fullName}/git/trees`, {
      method: 'POST',
      body: JSON.stringify({ base_tree: baseTreeSha, tree: treeEntries }),
    });

    const commit = await this.request<any>(`/repos/${fullName}/git/commits`, {
      method: 'POST',
      body: JSON.stringify({
        message: withCoAuthors(request.message, request.coAuthors),
        tree: tree.sha,
        parents: [head],
      }),
    });

    try {
      await this.request<any>(
        `/repos/${fullName}/git/refs/heads/${encodeURIComponent(request.branch)}`,
        {
          method: 'PATCH',
          // Never force. A rejected update is the conflict signal; forcing it
          // would silently discard whatever the other writer committed.
          body: JSON.stringify({ sha: commit.sha, force: false }),
        },
      );
    } catch (error) {
      // The branch moved between our check and this update. The commit object
      // itself is already stored and unreferenced — harmless, and GitHub
      // garbage-collects it.
      const current = await this.getRef(fullName, request.branch);
      throw new ForgeConflictError(request.branch, head, current);
    }

    return { sha: commit.sha, url: commit.html_url ?? `https://github.com/${fullName}/commit/${commit.sha}` };
  }

  async listCollaborators(fullName: string): Promise<Collaborator[]> {
    const raw = await this.request<any[]>(`/repos/${fullName}/collaborators?per_page=100`);
    return (raw ?? []).map((entry) => ({
      login: entry.login,
      id: String(entry.id),
      permission: permissionOf(entry.permissions),
      avatarUrl: entry.avatar_url ?? null,
    }));
  }

  async createRepo(request: CreateRepoRequest): Promise<Repo> {
    // An organisation repository is a different endpoint, not a field.
    const path = request.owner ? `/orgs/${request.owner}/repos` : '/user/repos';

    const raw = await this.request<any>(path, {
      method: 'POST',
      missing: 'throw',
      body: JSON.stringify({
        name: request.name,
        description: request.description ?? undefined,
        private: request.private,
        // See `ForgePort.createRepo`: a repository with no commit has no
        // default branch, and everything downstream reads one.
        auto_init: true,
      }),
    });

    if (!raw) throw new Error(`GitHub did not create ${request.name}.`);
    return toRepo(raw);
  }

  async listOrganizations(): Promise<ForgeOrganization[]> {
    const raw = await this.request<any[]>('/user/orgs?per_page=100');
    return (raw ?? []).map((org) => ({
      login: org.login,
      name: org.name ?? null,
      avatarUrl: org.avatar_url ?? null,
    }));
  }

  async inviteCollaborator(
    fullName: string,
    login: string,
    permission: RepoPermission,
  ): Promise<InviteOutcome> {
    const encoded = encodeURIComponent(login);

    let raw: any;
    try {
      raw = await this.request<any>(`/repos/${fullName}/collaborators/${encoded}`, {
        method: 'PUT',
        missing: 'throw',
        body: JSON.stringify({ permission: toGitHubRole(permission) }),
      });
    } catch (error) {
      // A 404 here is ambiguous between "no such user" and "no such
      // repository", and GitHub's message is the only thing that separates
      // them. The repository was resolved before this panel could render, so
      // the account is overwhelmingly the likelier of the two — but say which
      // one only when GitHub itself does.
      if (error instanceof Error && /not found/i.test(error.message)) {
        throw new ForgeUserNotFoundError(login);
      }
      throw error;
    }

    // 204 with no body: they could already reach the repository — an existing
    // collaborator, or an organisation member whose base permission already
    // covers it. Nothing was sent, and saying "invited" would have somebody
    // waiting for an email that does not exist.
    if (!raw) return { status: 'already-collaborator', login };

    return { status: 'invited', invitation: toInvitation(raw) };
  }

  async listInvitations(fullName: string): Promise<Invitation[]> {
    const raw = await this.request<any[]>(`/repos/${fullName}/invitations?per_page=100`);
    return (raw ?? []).map(toInvitation);
  }

  async cancelInvitation(fullName: string, invitationId: string): Promise<void> {
    await this.request<void>(
      `/repos/${fullName}/invitations/${encodeURIComponent(invitationId)}`,
      { method: 'DELETE' },
    );
  }

  async removeCollaborator(fullName: string, login: string): Promise<void> {
    await this.request<void>(
      `/repos/${fullName}/collaborators/${encodeURIComponent(login)}`,
      { method: 'DELETE' },
    );
  }

  async searchUsers(query: string, options: { limit?: number } = {}): Promise<ForgeUser[]> {
    const trimmed = query.trim();
    if (!trimmed) return [];

    const raw = await this.request<{ items?: any[] } | null>(
      `/search/users?q=${encodeURIComponent(trimmed)}+type:user&per_page=${Math.min(options.limit ?? 8, 30)}`,
    );

    // The search index lags account creation by minutes, and organisations are
    // filtered out above, so a handle typed exactly right can legitimately
    // return nothing. The invite field must therefore still accept a login it
    // cannot find here — the invitation itself is what decides.
    return (raw?.items ?? []).map((item) => ({
      login: item.login,
      id: String(item.id),
      name: item.name ?? null,
      avatarUrl: item.avatar_url ?? null,
    }));
  }

  private async defaultBranch(fullName: string): Promise<string> {
    const repo = await this.getRepo(fullName);
    return repo?.defaultBranch ?? 'main';
  }
}

/**
 * Reads GitHub's SSO challenge header.
 *
 * The shape is `required; url=https://github.com/orgs/acme/sso?...`. The
 * organisation is recovered from the URL rather than a field of its own,
 * because GitHub does not send one.
 */
export function parseSsoChallenge(
  header: string | null,
): { organization: string | null; authorizeUrl: string | null } | null {
  if (!header || !/required/i.test(header)) return null;

  const url = /url=(\S+)/i.exec(header)?.[1] ?? null;
  const organization = url ? (/\/orgs\/([^/?#]+)/.exec(url)?.[1] ?? null) : null;
  return { organization, authorizeUrl: url };
}

function toInvitation(raw: any): Invitation {
  return {
    id: String(raw.id),
    login: raw.invitee?.login ?? '',
    userId: raw.invitee?.id != null ? String(raw.invitee.id) : null,
    avatarUrl: raw.invitee?.avatar_url ?? null,
    permission: fromGitHubRole(raw.permissions),
    createdAt: raw.created_at ?? new Date().toISOString(),
    url: raw.html_url ?? null,
  };
}

function toRepo(raw: any): Repo {
  return {
    id: String(raw.id),
    fullName: raw.full_name,
    owner: raw.owner?.login ?? raw.full_name.split('/')[0],
    name: raw.name,
    defaultBranch: raw.default_branch ?? 'main',
    private: Boolean(raw.private),
    description: raw.description ?? null,
    cloneUrl: raw.clone_url,
    permission: permissionOf(raw.permissions),
    updatedAt: raw.updated_at ?? raw.pushed_at ?? new Date(0).toISOString(),
  };
}

/**
 * Appends `Co-authored-by:` trailers.
 *
 * Git requires a blank line before the trailer block, and duplicates are
 * dropped so a session that flushes repeatedly does not accumulate them.
 */
export function withCoAuthors(
  message: string,
  coAuthors: Array<{ name: string; email: string }> = [],
): string {
  if (coAuthors.length === 0) return message;

  const seen = new Set<string>();
  const trailers: string[] = [];
  for (const author of coAuthors) {
    const trailer = `Co-authored-by: ${author.name} <${author.email}>`;
    if (seen.has(trailer.toLowerCase())) continue;
    seen.add(trailer.toLowerCase());
    if (message.includes(trailer)) continue;
    trailers.push(trailer);
  }
  if (trailers.length === 0) return message;

  return `${message.trimEnd()}\n\n${trailers.join('\n')}\n`;
}

/** Base64 from the GitHub Contents API, which wraps lines at 60 characters. */
export function decodeBase64(encoded: string): string {
  const cleaned = encoded.replace(/\s/g, '');
  if (!cleaned) return '';
  const binary = atob(cleaned);
  // atob yields Latin-1; decoding as UTF-8 is what makes non-ASCII text survive.
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return new TextDecoder('utf-8').decode(bytes);
}
