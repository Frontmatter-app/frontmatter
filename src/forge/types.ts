/**
 * Git hosting provider types.
 *
 * "Forge" rather than "GitHub" throughout, deliberately. GitHub is one
 * instance, and naming the abstraction after it is how a codebase ends up with
 * GitHub assumptions in places that never meant to have them. GitLab, Gitea and
 * a plain remote are all first-class.
 */

export type ForgeKind = 'github' | 'gitlab' | 'gitea';

export interface ForgeAccount {
  kind: ForgeKind;
  /** The provider's own id, stable across renames. */
  id: string;
  /** Handle as the provider displays it. */
  login: string;
  name: string | null;
  avatarUrl: string | null;
  /** May be null: providers let users hide their address. */
  email: string | null;
}

export interface Repo {
  id: string;
  /** `owner/name`, as a user would type it. */
  fullName: string;
  owner: string;
  name: string;
  defaultBranch: string;
  private: boolean;
  description: string | null;
  cloneUrl: string;
  /** What the signed-in account may do. Drives read-only UI. */
  permission: RepoPermission;
  updatedAt: string;
}

export type RepoPermission = 'read' | 'write' | 'admin';

export interface Branch {
  name: string;
  /** Commit sha at the tip. */
  sha: string;
  protected: boolean;
}

export interface TreeEntry {
  path: string;
  type: 'file' | 'directory';
  sha: string;
  /** Bytes. Absent for directories, and for providers that omit it. */
  size?: number;
}

export interface FileContent {
  path: string;
  text: string;
  /** Blob sha — the file's identity, not the commit's. */
  sha: string;
  /** Commit the content was read at, so a writer can detect a moved ref. */
  commitSha: string;
}

export interface Collaborator {
  login: string;
  id: string;
  permission: RepoPermission;
  avatarUrl: string | null;
}

/**
 * Somebody who has been asked, but has not answered yet.
 *
 * Kept separate from `Collaborator` rather than folded in with a flag, because
 * the two support different operations — an invitation is withdrawn, a
 * collaborator is removed — and because conflating them would let the UI offer
 * an action the provider has no endpoint for.
 */
export interface Invitation {
  /** The provider's invitation id, which is what withdrawing it needs. */
  id: string;
  login: string;
  userId: string | null;
  avatarUrl: string | null;
  permission: RepoPermission;
  createdAt: string;
  /** Where the invitee goes to accept. Null when the provider omits it. */
  url: string | null;
}

/** An organisation the signed-in account can create repositories under. */
export interface ForgeOrganization {
  login: string;
  name: string | null;
  avatarUrl: string | null;
}

/** A person who could be invited. The result of a directory search. */
export interface ForgeUser {
  login: string;
  id: string;
  name: string | null;
  avatarUrl: string | null;
}

export interface CreateRepoRequest {
  name: string;
  description?: string | null;
  private: boolean;
  /**
   * An organisation to create it under. Omitted means the signed-in account.
   *
   * Worth offering rather than assuming: a shared document usually belongs to
   * the org whose members are going to be invited to it, and a repository
   * created in the wrong place cannot be moved without breaking every clone.
   */
  owner?: string | null;
}

/**
 * What inviting somebody actually did.
 *
 * Providers answer "invited" and "they already had access" differently but
 * successfully — GitHub returns 201 with an invitation for the first and a
 * bare 204 for the second. Reporting both as plain success would tell somebody
 * an invitation is on its way when nothing was sent.
 */
export type InviteOutcome =
  | { status: 'invited'; invitation: Invitation }
  | { status: 'already-collaborator'; login: string };

/** One file's desired state in a commit. `null` content deletes it. */
export interface FileChange {
  path: string;
  content: string | null;
  /**
   * How to read `content`.
   *
   * Defaults to `utf-8`. An image has no text form, so its bytes travel
   * base64-encoded and the adapter tells the provider which it is being given.
   * Sending base64 as UTF-8 does not fail — it commits a file containing the
   * base64 *text*, which is a plausible-looking image that no viewer can open.
   */
  encoding?: 'utf-8' | 'base64';
}

export interface CommitRequest {
  branch: string;
  message: string;
  changes: FileChange[];
  /**
   * The commit this change was authored against.
   *
   * The forge rejects the write if the branch has moved past it, which is what
   * turns a blind overwrite into a detectable conflict the caller can
   * reconcile. Omitting it means "whatever the tip is", which is only safe when
   * nothing else could be writing.
   */
  expectedHeadSha?: string;
  /**
   * Additional authors, rendered as `Co-authored-by:` trailers.
   *
   * A collaborative editing session produces one commit containing several
   * people's writing. Attributing it solely to whoever happened to flush the
   * room would be a quiet lie about who wrote what.
   */
  coAuthors?: Array<{ name: string; email: string }>;
}

export interface CommitResult {
  sha: string;
  url: string;
}

/** Raised when the branch moved between read and write. */
export class ForgeConflictError extends Error {
  constructor(
    readonly branch: string,
    readonly expectedSha: string,
    readonly actualSha: string | null,
  ) {
    super(
      `The branch "${branch}" has moved since this change was based on ${expectedSha.slice(0, 7)}.`,
    );
    this.name = 'ForgeConflictError';
  }
}

export class ForgeAuthError extends Error {
  constructor(message = 'The connection to your git provider is no longer valid.') {
    super(message);
    this.name = 'ForgeAuthError';
  }
}

/**
 * Raised when a named account does not exist at the provider.
 *
 * Its own class because a mistyped username is the single most likely thing to
 * go wrong when inviting somebody, and it is the one failure the person can fix
 * themselves. Surfacing it as a generic error would put "not found" in front of
 * a user who cannot tell whether they typed it wrong or lack permission.
 */
export class ForgeUserNotFoundError extends Error {
  constructor(readonly login: string) {
    super(`There is no account called "${login}".`);
    this.name = 'ForgeUserNotFoundError';
  }
}

/**
 * Raised when an organisation requires SSO the current token has not passed.
 *
 * Indistinguishable from an ordinary 403 by status alone; the provider marks it
 * in a header. Telling somebody "forbidden" when the true answer is "authorise
 * this token for your organisation, here is the link" sends them to an
 * administrator for a problem they can solve in two clicks.
 */
export class ForgeSsoError extends Error {
  constructor(
    readonly organization: string | null,
    readonly authorizeUrl: string | null,
  ) {
    super(
      organization
        ? `Your token has not been authorised for ${organization}.`
        : 'Your token has not been authorised for that organisation.',
    );
    this.name = 'ForgeSsoError';
  }
}

export class ForgeRateLimitError extends Error {
  constructor(readonly resetAt: Date | null) {
    super(
      resetAt
        ? `Rate limited by the provider until ${resetAt.toLocaleTimeString()}.`
        : 'Rate limited by the provider.',
    );
    this.name = 'ForgeRateLimitError';
  }
}
