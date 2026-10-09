import { showAlertDialog } from '../lib/tauriDialog';

/**
 * Historical guard for repository actions.
 * In the standalone offline application, local users are always authenticated.
 */
export async function guardRepoAuth(
  _isRepoContext: boolean,
  _user: unknown,
  _description: string,
): Promise<boolean> {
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
