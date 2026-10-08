import { guardRepoAuth, guardRepoPermission } from '../auth/permissionGuards';
import type { EffectiveRepoPermissions } from '../auth/useRepoPermissions';

export const canCreateInCurrentContext = async (
  isRepoContext: boolean,
  user: unknown,
  perms: EffectiveRepoPermissions,
): Promise<boolean> => {
  if (!(await guardRepoAuth(isRepoContext, user, 'create files in a shared repository.'))) return false;
  if (!(await guardRepoPermission(perms.createFiles, 'create files'))) return false;
  return true;
};

export const canOpenLocalInCurrentContext = async (
  isRepoContext: boolean,
  user: unknown,
  perms: EffectiveRepoPermissions,
): Promise<boolean> => {
  if (!(await guardRepoAuth(isRepoContext, user, 'open local files in a shared repository.'))) return false;
  if (!(await guardRepoPermission(perms.openLocalFiles, 'open local files'))) return false;
  return true;
};
