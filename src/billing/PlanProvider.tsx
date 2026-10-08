/**
 * Capability state for the app.
 *
 * Previously this subscribed to a Firestore user document and derived
 * `isAuthor` / `isTeam` from `plan` and `planStatus`. There is no Firestore any
 * more, and no plan to read: the open-source build has every capability.
 *
 * The two capability flags keep their previous shape on purpose. Roughly forty
 * modules read `usePlan()` or `usePlanStore`, and rewriting them all to ask a
 * different question would be a large, risky diff that changes no behaviour —
 * every one of those checks now passes.
 *
 * **The team fields are gone.** They were placeholders for teams returning in
 * the git-backed phase, and teams did return — as repositories. The questions
 * they stood in for now have real answers somewhere else, so keeping empty
 * versions here would mean two sources for each one:
 *
 *   - `activeContext` chose between a personal and a team workspace folder.
 *     There is one folder; a workspace is a folder that may contain a
 *     repository, and whether it does is `useRepoPermissions().isRepoContext`.
 *   - `isAdmin` is `repo.permission === 'admin'`, which the forge answers.
 *   - `teamId`, `ownedTeamId`, `teamMemberships` and `teamDoc` described a
 *     `teams` collection. A repository is its own roster.
 *   - `switchWorkspace` switched between those folders and had one caller, a
 *     workspace list that could only ever render empty.
 */
import React, { createContext, useContext } from 'react';
import { create } from 'zustand';
import { getEntitlements } from './entitlements';

export type PlanType = 'free' | 'author' | 'team' | 'enterprise';
export type PlanStatus = 'active' | 'past_due' | 'canceled' | null;

interface PlanContextType {
  plan: PlanType;
  planStatus: PlanStatus;
  isAuthor: boolean;
  isTeam: boolean;
  isLoading: boolean;
}

const PlanContext = createContext<PlanContextType>({
  plan: 'free',
  planStatus: null,
  isAuthor: true,
  isTeam: true,
  isLoading: false,
});

export const usePlanStore = create<{
  plan: PlanType;
  planStatus: PlanStatus;
  isAuthor: boolean;
  isTeam: boolean;
}>(() => ({
  plan: 'free',
  planStatus: null,
  // Non-React readers (DocumentRegistry, the editor hooks) read these
  // synchronously, so they must be permissive from the first tick rather than
  // after an effect has run.
  isAuthor: true,
  isTeam: true,
}));

export function PlanProvider({ children }: { children: React.ReactNode }) {
  const entitlements = getEntitlements();

  return (
    <PlanContext.Provider
      value={{
        plan: 'free',
        planStatus: null,
        isAuthor: entitlements.canSync,
        isTeam: entitlements.canCollaborate,
        isLoading: false,
      }}
    >
      {children}
    </PlanContext.Provider>
  );
}

export function usePlan() {
  return useContext(PlanContext);
}
