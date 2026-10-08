import React, { createContext, useContext } from 'react';
import { useAuth } from '../auth/AuthProvider';
import { usePlan } from '../billing/PlanProvider';
import { useWorkspacePermissions, EffectiveRepoPermissions } from '../auth/useRepoPermissions';
import { getCurrentUserName } from '../lib/userName';

interface SidebarContextValue {
  user: ReturnType<typeof useAuth>['user'];
  isRepoContext: boolean;
  isAdmin: boolean;
  isAuthor: boolean;
  perms: EffectiveRepoPermissions;
  currentUserName: string;
}

const SidebarCtx = createContext<SidebarContextValue | null>(null);

export function SidebarProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const { isAuthor } = usePlan();
  const perms = useWorkspacePermissions();

  /**
   * **These two changed source, and with it their answers.**
   *
   * `isRepoContext` was `activeContext.type === 'team'`, which nothing had been
   * able to make true since the `teams` collection went. Every gate downstream
   * is written as `!isRepoContext || permitted`, so a permanently false value
   * meant every gate was permanently open — `.frontmatter/permissions.toml`
   * was parsed, resolved, and then had no effect on anything in this tree.
   *
   * It now comes from the repository, so those gates do what they say. In a
   * folder that is not a repository it is still false and everything stays
   * open, which is the common case and the right one: these are the user's own
   * files.
   */
  const isRepoContext = perms.isRepoContext;
  const currentUserName = getCurrentUserName(user);

  return (
    <SidebarCtx.Provider
      value={{
        user,
        isRepoContext,
        isAdmin: perms.isAdmin,
        isAuthor,
        perms,
        currentUserName,
      }}
    >
      {children}
    </SidebarCtx.Provider>);
}

export function useSidebarContext(): SidebarContextValue {
  const ctx = useContext(SidebarCtx);
  if (!ctx) throw new Error('useSidebarContext must be used within SidebarProvider');
  return ctx;
}
