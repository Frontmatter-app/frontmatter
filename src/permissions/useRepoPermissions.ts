/**
 * The current workspace's permissions, from its repository.
 *
 * Answers what `teamPermissions.ts` used to answer, from a source that still
 * exists. The ceiling comes from the forge; `.frontmatter/permissions.toml`
 * refines it downwards. See `repoPermissions.ts` for why that direction is the
 * only safe one.
 *
 * **A folder that is not a repository keeps full permissions.** That is not a
 * fallback, it is the main case: Frontmatter is a local editor first, and
 * asking a git provider what somebody may do with files on their own disk would
 * be both wrong and impossible offline.
 */
import { useEffect, useMemo, useState } from 'react';
import { useWorkspace } from '../workspace/WorkspaceProvider';
import { resolveDocumentBinding } from '../forge/documentBinding';
import { resolveRepositoryContext } from '../forge/workspaceRepository';
import { forgeFor } from '../forge/useForgeConnection';
import { isConnected } from '../forge/tokenStore';
import {
  EMPTY_PERMISSIONS_FILE,
  PERMISSIONS_PATH,
  ceilingFor,
  effectivePermissions,
  fileAccessFor,
  parsePermissionsToml,
  type RepoCapabilities,
  type PermissionsFile,
} from './repoPermissions';
import type { RepoPermission } from '../forge/types';

export interface EffectiveRepoPermissions extends RepoCapabilities {
  /** Whether this workspace is a repository somebody else could also be in. */
  isRepoContext: boolean;
  /** Whether this account administers the repository. */
  isAdmin: boolean;
  /** What the forge said, before the file narrowed it. */
  ceiling: RepoPermission | null;
  /** Whether a permissions file exists but could not be read. */
  malformedPermissionsFile: boolean;
  canSeeFile: (path?: string) => boolean;
  canWriteFile: (path?: string) => boolean;
  canReviseFile: (path?: string) => boolean;
}

interface Loaded {
  permission: RepoPermission;
  file: PermissionsFile | null;
}

/** Permissions change on the scale of days; re-reading them per render does not. */
const TTL_MS = 5 * 60 * 1000;
const cache = new Map<string, { value: Loaded; expiresAt: number }>();
const inFlight = new Map<string, Promise<Loaded | null>>();

async function load(workspacePath: string): Promise<Loaded | null> {
  const repository = await resolveRepositoryContext(workspacePath);
  // Any file in the workspace answers the same question about the repository;
  // the binding is only used to learn which repository and branch it is.
  const binding = resolveDocumentBinding(repository, `${repository.root ?? ''}/.`);
  if (binding.status !== 'bound') return null;
  if (!(await isConnected(binding.forge.kind))) return null;

  const key = `${binding.target.repo}@${binding.target.branch}`;
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const pending = inFlight.get(key);
  if (pending) return pending;

  const work = (async (): Promise<Loaded | null> => {
    let forge;
    try {
      forge = forgeFor(binding.forge.kind);
    } catch {
      return null;
    }

    const repo = await forge.getRepo(binding.target.repo).catch(() => null);
    if (!repo) return null;

    const raw = await forge
      .getFile(binding.target.repo, PERMISSIONS_PATH, binding.target.branch)
      .catch(() => null);

    // `null` file means there is no permissions file, which is the common case
    // and means no restrictions. A file that exists and does not parse is
    // reported separately, because silently ignoring somebody's rules is worse
    // than telling them the rules are broken.
    const file = raw ? parsePermissionsToml(raw.text) : EMPTY_PERMISSIONS_FILE;
    return { permission: repo.permission, file };
  })();

  inFlight.set(key, work);
  try {
    const value = await work;
    if (value) cache.set(key, { value, expiresAt: Date.now() + TTL_MS });
    return value;
  } finally {
    inFlight.delete(key);
  }
}

/** Drops what is known, so the next ask goes back to the forge. */
export function forgetRepoPermissions(): void {
  cache.clear();
}

export function useRepoPermissions(workspacePath: string | null): EffectiveRepoPermissions {
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoaded(null);
    if (!workspacePath) return;

    void load(workspacePath)
      .then((value) => {
        if (!cancelled) setLoaded(value);
      })
      .catch(() => {
        // Offline, or a repository the account cannot see. The workspace stays
        // exactly as usable as it was; permissions simply are not narrowed.
        if (!cancelled) setLoaded(null);
      });

    return () => {
      cancelled = true;
    };
  }, [workspacePath]);

  return useMemo(() => {
    if (!loaded) {
      // Not a repository, not connected, or not yet known. Full permissions:
      // these are the user's own files.
      const ceiling = ceilingFor('admin');
      return {
        ...ceiling,
        addToTeam: false,
        isRepoContext: false,
        isAdmin: false,
        ceiling: null,
        malformedPermissionsFile: false,
        canSeeFile: () => true,
        canWriteFile: () => true,
        canReviseFile: () => true,
      };
    }

    const ceiling = ceilingFor(loaded.permission);
    const file = loaded.file ?? EMPTY_PERMISSIONS_FILE;
    const effective = effectivePermissions(ceiling, file);

    return {
      ...effective,
      isRepoContext: true,
      isAdmin: loaded.permission === 'admin',
      ceiling: loaded.permission,
      malformedPermissionsFile: loaded.file === null,
      canSeeFile: (path?: string) => fileAccessFor(path, ceiling, file).see,
      canWriteFile: (path?: string) => fileAccessFor(path, ceiling, file).write,
      canReviseFile: (path?: string) => fileAccessFor(path, ceiling, file).revise,
    };
  }, [loaded]);
}

/**
 * The open workspace's permissions — the form nearly every caller wants.
 *
 * This is what `useTeamPermissions` was, minus the translation layer. That
 * function existed to keep the old vocabulary alive while the source changed
 * underneath it, mapping `isRepoContext` back to `isTeamContext` and `isAdmin`
 * back to `isTeamOwner` for seventeen importers. Both names now say the same
 * thing on both sides of the call, so there is nothing left for it to
 * translate and one hook fewer to keep in step.
 *
 * The parameterised `useRepoPermissions` above stays for a caller that knows
 * which path it means; this one is for the common case that means "here".
 */
export function useWorkspacePermissions(): EffectiveRepoPermissions {
  const { workspacePath } = useWorkspace();
  return useRepoPermissions(workspacePath);
}
