import type { Session } from '@supabase/supabase-js';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { can, type Me, type Permission } from '@grantly/shared';
import { api, ApiError } from './api';
import { supabase } from './supabase';

interface AuthState {
  session: Session | null;
  ready: boolean;
  me: Me | undefined;
  meError: unknown;
  meLoading: boolean;
  can: (p: Permission) => boolean;
  isOwner: boolean;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const qc = useQueryClient();

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setReady(true);
    });
    const { data } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      if (event === 'SIGNED_OUT') qc.clear();
    });
    return () => data.subscription.unsubscribe();
  }, [qc]);

  const meQuery = useQuery({
    queryKey: ['me', session?.user.id],
    queryFn: () => api.get<Me>('/me'),
    enabled: Boolean(session),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: (count, err) => !(err instanceof ApiError && [401, 403].includes(err.status)) && count < 3,
  });

  const value = useMemo<AuthState>(
    () => ({
      session,
      ready,
      me: meQuery.data,
      meError: meQuery.error,
      meLoading: meQuery.isLoading,
      can: (p) => can(meQuery.data?.permissions, p),
      isOwner: Boolean(meQuery.data?.role.isSystem),
      signOut: async () => {
        await supabase.auth.signOut();
        qc.clear();
      },
    }),
    [session, ready, meQuery.data, meQuery.error, meQuery.isLoading, qc],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
