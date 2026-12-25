import React, { createContext, useContext } from 'react';

interface SidebarContextValue {
  user: null;
  isRepoContext: boolean;
  isAdmin: boolean;
  isAuthor: boolean;
  currentUserName: string;
}

const SidebarCtx = createContext<SidebarContextValue | null>(null);

export function SidebarProvider({ children }: { children: React.ReactNode }) {
  return (
    <SidebarCtx.Provider
      value={{
        user: null,
        isRepoContext: false,
        isAdmin: true,
        isAuthor: true,
        currentUserName: 'Local User',
      }}
    >
      {children}
    </SidebarCtx.Provider>
  );
}

export function useSidebarContext(): SidebarContextValue {
  const ctx = useContext(SidebarCtx);
  if (!ctx) throw new Error('useSidebarContext must be used within SidebarProvider');
  return ctx;
}
