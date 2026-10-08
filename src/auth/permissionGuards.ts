/**
 * Refusing an action, with a reason on screen.
 *
 * Two guards, and the difference between them is the whole content of this
 * file. Both used to take an `isTeamContext` flag deciding whether they
 * applied at all. Only one of them still does, and working out why is what
 * closed a bug: the flag was `activeContext.type === 'team'`, permanently
 * false, so every gate reading `!isTeamContext || permitted` was permanently
 * open and `.frontmatter/permissions.toml` was parsed and then ignored.
 *
 * **`guardRepoPermission` no longer asks.** A permission is already the answer
 * for a folder that is not a repository: `useRepoPermissions` returns the full
 * `admin` ceiling there, because these are the user's own files and asking a
 * git provider what they may do with them would be both wrong and impossible
 * offline. So `perms.createFiles` is *already* true outside a repository, and a
 * second flag saying "and anyway, don't apply this" was a duplicate that had to
 * agree with the first. It did not, which is how the bug happened. One source
 * now decides, in one place.
 *
 * **`guardRepoAuth` still asks**, because it is a different question. It is not
 * "may you do this" but "we need to know who you are before you do this in a
 * shared repository" — and outside one there is nobody to identify you to. A
 * signed-out person editing their own folder must not be stopped.
 */
import { showAlertDialog } from '../lib/tauriDialog';

export async function guardRepoAuth(
  isRepoContext: boolean,
  user: unknown,
  description: string,
): Promise<boolean> {
  if (isRepoContext && !user) {
    await showAlertDialog('Authentication Required', `Please sign in to ${description}.`);
    return false;
  }
  return true;
}

export async function guardRepoPermission(
  hasPermission: boolean,
  actionName: string,
): Promise<boolean> {
  if (!hasPermission) {
    await showAlertDialog(
      'Permission Denied',
      `You do not have permission to ${actionName} in this repository.`,
    );
    return false;
  }
  return true;
}
