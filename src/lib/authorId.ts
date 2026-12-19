import { invoke } from '../filesystem/tauriCommands';
import { isConnected } from '../forge/tokenStore';
import { forgeFor } from '../forge/useForgeConnection';

let cached: string | null = null;

/**
 * The name that should appear on notes and suggestions.
 *
 * Prefers `git config user.name`, then the connected GitHub login, then a
 * local fallback so a brand-new folder still has an author.
 */
export async function resolveAuthorId(workspacePath?: string | null): Promise<string> {
  if (cached) return cached;

  try {
    const gitName = await invoke<string | null>('git_user_name', { path: workspacePath ?? null });
    if (gitName?.trim()) {
      cached = gitName.trim();
      return cached;
    }
  } catch {
    // Not a repository, or git is missing. Fall through.
  }

  try {
    if (await isConnected('github')) {
      const account = await forgeFor('github').getAccount();
      const login = account?.name || account?.login;
      if (login) {
        cached = login;
        return cached;
      }
    }
  } catch {
    // Offline or a stale connection.
  }

  cached = 'You';
  return cached;
}

export function resetAuthorIdCache(): void {
  cached = null;
}
