import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

const KEY = 'grantly.scope';
const LAST_GRANT = 'grantly.lastGrant';
const LAST_CATEGORY = 'grantly.lastCategory';

interface ScopeState {
  grantId: string | null;
  setGrantId: (id: string | null) => void;
}

const ScopeContext = createContext<ScopeState | null>(null);

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    return;
  }
}

export function GrantScopeProvider({ children }: { children: ReactNode }) {
  const [grantId, setState] = useState<string | null>(() => read(KEY));
  const setGrantId = useCallback((id: string | null) => {
    setState(id);
    write(KEY, id);
  }, []);
  const value = useMemo(() => ({ grantId, setGrantId }), [grantId, setGrantId]);
  return <ScopeContext.Provider value={value}>{children}</ScopeContext.Provider>;
}

export function useGrantScope(): ScopeState {
  const ctx = useContext(ScopeContext);
  if (!ctx) throw new Error('useGrantScope must be used inside GrantScopeProvider');
  return ctx;
}

export const lastUsed = {
  grant: () => read(LAST_GRANT),
  category: () => read(LAST_CATEGORY),
  remember: (grantId: string, categoryId: string) => {
    write(LAST_GRANT, grantId);
    write(LAST_CATEGORY, categoryId);
  },
};
