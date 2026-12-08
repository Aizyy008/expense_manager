const raw = {
  VITE_API_URL: import.meta.env.VITE_API_URL as string | undefined,
  VITE_SUPABASE_URL: import.meta.env.VITE_SUPABASE_URL as string | undefined,
  VITE_SUPABASE_PUBLISHABLE_KEY: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined,
};

export const missingConfig = Object.entries(raw)
  .filter(([, v]) => !v || !v.trim())
  .map(([k]) => k);

const clean = (v: string | undefined) => (v ?? '').trim().replace(/\/$/, '');

export const config = {
  apiUrl: clean(raw.VITE_API_URL),
  supabaseUrl: clean(raw.VITE_SUPABASE_URL),
  supabaseKey: clean(raw.VITE_SUPABASE_PUBLISHABLE_KEY),
};
