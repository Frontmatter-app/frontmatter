/**
 * What this account may do in this repository.
 *
 * This replaced a `teamPermissions.ts` that derived permissions from a groups
 * map on a team document. There is no team document any more, and no shim
 * translating between the two vocabularies either — the repository already
 * knows who may do what. Permissions come from two places, and the
 * relationship between them is the single most important thing in this file:
 *
 *     effective = min(forge ceiling, .frontmatter/permissions.toml)
 *
 * **A rule may only restrict. It may never grant.** The forge decides the
 * ceiling — `read`, `write` or `admin` on the repository — and that is the part
 * the server can and does enforce. The TOML file refines *downwards* from
 * there: a team can say "nobody edits the handbook directly" and have it mean
 * something, but cannot write a file that hands somebody write access the forge
 * never gave them. Without that direction the file would be a way to grant
 * yourself permissions by editing a file you already have permission to edit.
 *
 * **Be honest about what this enforces.** The ceiling is real: the sync server
 * checks it and the forge refuses writes above it. The TOML refinement is
 * **client-enforced only** — it shapes this app's interface, and somebody using
 * `git` directly is bound by the forge's answer and nothing here. It is a
 * coordination tool, not a security boundary, and the docs say so.
 */
import type { RepoPermission } from '../forge/types';

export const PERMISSIONS_PATH = '.frontmatter/permissions.toml';

/**
 * The actions a person can be allowed or refused.
 *
 * These names are the `permissions.toml` vocabulary — `KEY_ALIASES` below is
 * the only translation, and it is `snake_case` to `camelCase` and nothing
 * more. Renaming one of these renames a key in a file somebody has written.
 */
export interface RepoCapabilities {
  openLocalFiles: boolean;
  createFiles: boolean;
  createFolders: boolean;
  renameFiles: boolean;
  deleteFiles: boolean;
  export: boolean;
  addToTeam: boolean;
  offlineAccess: boolean;
  gitInit: boolean;
  gitCommit: boolean;
  gitPush: boolean;
  gitPull: boolean;
  gitBranch: boolean;
}

/** How a rule may speak about the files it matches. */
export interface PathRule {
  paths: string[];
  see?: boolean;
  write?: boolean;
  revise?: boolean;
}

export interface PermissionsFile {
  /** Blanket restrictions, applied before any path rule. */
  defaults: Partial<RepoCapabilities>;
  rules: PathRule[];
}

export const EMPTY_PERMISSIONS_FILE: PermissionsFile = { defaults: {}, rules: [] };

const ACTION_KEYS: Array<keyof RepoCapabilities> = [
  'openLocalFiles',
  'createFiles',
  'createFolders',
  'renameFiles',
  'deleteFiles',
  'export',
  'addToTeam',
  'offlineAccess',
  'gitInit',
  'gitCommit',
  'gitPush',
  'gitPull',
  'gitBranch',
];

/** `snake_case` in the file, `camelCase` in the code. */
const KEY_ALIASES: Record<string, keyof RepoCapabilities> = {
  open_local_files: 'openLocalFiles',
  create_files: 'createFiles',
  create_folders: 'createFolders',
  rename_files: 'renameFiles',
  delete_files: 'deleteFiles',
  export: 'export',
  add_to_team: 'addToTeam',
  offline_access: 'offlineAccess',
  git_init: 'gitInit',
  git_commit: 'gitCommit',
  git_push: 'gitPush',
  git_pull: 'gitPull',
  git_branch: 'gitBranch',
};

/**
 * What the forge's answer allows, before any rule narrows it.
 *
 * `read` keeps the two things reading legitimately implies — having a local
 * copy, and getting your own work out of the app — and refuses everything that
 * writes. `addToTeam` needs `admin` because inviting a collaborator is an
 * administrative act on the repository, and the forge will refuse it from
 * anybody else however this file is configured.
 */
export function ceilingFor(permission: RepoPermission): RepoCapabilities {
  const canWrite = permission === 'write' || permission === 'admin';
  return {
    openLocalFiles: true,
    createFiles: canWrite,
    createFolders: canWrite,
    renameFiles: canWrite,
    deleteFiles: canWrite,
    export: true,
    addToTeam: permission === 'admin',
    offlineAccess: true,
    gitInit: canWrite,
    gitCommit: canWrite,
    gitPush: canWrite,
    gitPull: true,
    gitBranch: canWrite,
  };
}

/**
 * The ceiling, narrowed by the file's blanket defaults.
 *
 * `&&` in every position, never `||`. That one operator is what makes the
 * "restrict only" rule true by construction rather than by review.
 */
export function effectivePermissions(
  ceiling: RepoCapabilities,
  file: PermissionsFile = EMPTY_PERMISSIONS_FILE,
): RepoCapabilities {
  const out = { ...ceiling };
  for (const key of ACTION_KEYS) {
    const declared = file.defaults[key];
    if (declared === false) out[key] = false;
  }
  return out;
}

export interface FileAccess {
  see: boolean;
  write: boolean;
  revise: boolean;
}

/**
 * What the rules say about one path.
 *
 * Every matching rule is applied in order, and each may only take access away.
 * Later rules therefore cannot re-open what an earlier one closed — which is
 * deliberate: a file whose meaning depends on rule ordering is one nobody can
 * reason about, and the safe reading of "two rules disagree" is the stricter
 * one.
 */
export function fileAccessFor(
  path: string | undefined,
  ceiling: RepoCapabilities,
  file: PermissionsFile = EMPTY_PERMISSIONS_FILE,
): FileAccess {
  const base: FileAccess = {
    see: true,
    // Writing a file is bounded by whether this account may commit at all.
    write: ceiling.gitCommit,
    revise: ceiling.gitCommit,
  };
  if (!path) return base;

  const normalised = path.replace(/^\.?\//, '');
  for (const rule of file.rules) {
    if (!rule.paths.some((pattern) => matchesGlob(pattern, normalised))) continue;
    if (rule.see === false) base.see = false;
    if (rule.write === false) base.write = false;
    if (rule.revise === false) base.revise = false;
  }
  return base;
}

/**
 * A small glob matcher: `**`, `*` and `?`.
 *
 * `**` crosses directory separators, `*` does not — the distinction people
 * expect from `.gitignore` and every editor's exclude list. Written out rather
 * than pulled in because the alternative is a dependency for twenty lines.
 */
export function matchesGlob(pattern: string, path: string): boolean {
  // Sentinels that cannot occur in a glob, so the `**` forms are set aside
  // before the single-star rule runs and cannot be half-rewritten by it.
  const GLOBSTAR_SLASH = '\u0000S';
  const GLOBSTAR = '\u0000G';

  const expression = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\//g, GLOBSTAR_SLASH)
    .replace(/\*\*/g, GLOBSTAR)
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    // `docs/**/x` matches `docs/x` as well as `docs/a/b/x`, which is what
    // everyone expects from the pattern and what `.gitignore` does.
    .split(GLOBSTAR_SLASH)
    .join('(?:.*/)?')
    .split(GLOBSTAR)
    .join('.*');

  try {
    return new RegExp(`^${expression}$`).test(path);
  } catch {
    // A pattern that will not compile matches nothing, rather than everything.
    return false;
  }
}

/**
 * Reads the subset of TOML this file needs.
 *
 * Deliberately a subset, and deliberately not a dependency: what a permissions
 * file contains is tables, arrays of tables, booleans and string arrays.
 * Datetimes, nested inline tables and multi-line strings are not accepted, and
 * a file using them fails to parse rather than being half-understood.
 *
 * Returns null for anything unparseable. The caller treats that as "no file",
 * which leaves the forge ceiling standing — the safe direction, since the file
 * can only ever have made things stricter.
 */
export function parsePermissionsToml(text: string): PermissionsFile | null {
  const file: PermissionsFile = { defaults: {}, rules: [] };
  let target: 'defaults' | 'rule' | 'unknown' = 'unknown';
  let rule: PathRule | null = null;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = stripComment(rawLine).trim();
    if (!line) continue;

    const arrayTable = /^\[\[\s*([A-Za-z0-9_.-]+)\s*\]\]$/.exec(line);
    if (arrayTable) {
      if (arrayTable[1] !== 'rules') {
        target = 'unknown';
        continue;
      }
      rule = { paths: [] };
      file.rules.push(rule);
      target = 'rule';
      continue;
    }

    const table = /^\[\s*([A-Za-z0-9_.-]+)\s*\]$/.exec(line);
    if (table) {
      target = table[1] === 'defaults' ? 'defaults' : 'unknown';
      rule = null;
      continue;
    }

    const pair = /^([A-Za-z0-9_.-]+)\s*=\s*(.+)$/.exec(line);
    if (!pair) return null;

    const [, key, rawValue] = pair;
    const value = parseValue(rawValue.trim());
    if (value === undefined) return null;

    if (target === 'defaults') {
      const mapped = KEY_ALIASES[key];
      // An unknown key is ignored rather than fatal: a newer Frontmatter may
      // write a permission this build has never heard of, and refusing the
      // whole file would take every other rule down with it.
      if (mapped && typeof value === 'boolean') file.defaults[mapped] = value;
      continue;
    }

    if (target === 'rule' && rule) {
      if (key === 'paths' && Array.isArray(value)) rule.paths = value;
      else if (key === 'path' && typeof value === 'string') rule.paths = [value];
      else if (key === 'see' && typeof value === 'boolean') rule.see = value;
      else if (key === 'write' && typeof value === 'boolean') rule.write = value;
      else if (key === 'revise' && typeof value === 'boolean') rule.revise = value;
    }
  }

  return file;
}

/** Removes a trailing comment, respecting quotes so a `#` inside a string survives. */
function stripComment(line: string): string {
  let inString = false;
  for (let i = 0; i < line.length; i++) {
    const character = line[i];
    if (character === '"') inString = !inString;
    else if (character === '#' && !inString) return line.slice(0, i);
  }
  return line;
}

function parseValue(raw: string): string | boolean | string[] | undefined {
  if (raw === 'true') return true;
  if (raw === 'false') return false;

  if (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) {
    return raw.slice(1, -1);
  }

  if (raw.startsWith('[') && raw.endsWith(']')) {
    const body = raw.slice(1, -1).trim();
    if (!body) return [];
    const items: string[] = [];
    for (const piece of body.split(',')) {
      const trimmed = piece.trim();
      if (!trimmed) continue;
      if (!trimmed.startsWith('"') || !trimmed.endsWith('"')) return undefined;
      items.push(trimmed.slice(1, -1));
    }
    return items;
  }

  return undefined;
}
