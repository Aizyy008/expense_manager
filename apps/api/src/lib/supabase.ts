import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export function createAdminClient(url: string, secretKey: string): SupabaseClient {
  return createClient(url, secretKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
}
