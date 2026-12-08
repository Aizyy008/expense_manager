import { toast } from 'sonner';
import { config } from './env';
import { supabase } from './supabase';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields?: Record<string, string>,
    public details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

let wakeToastId: string | number | undefined;

async function token(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  form?: FormData;
  query?: Record<string, string | number | boolean | undefined | null>;
  raw?: boolean;
  signal?: AbortSignal;
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const url = new URL(config.apiUrl + path);
  for (const [k, v] of Object.entries(options.query ?? {})) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  const headers: Record<string, string> = {};
  const t = await token();
  if (t) headers.Authorization = `Bearer ${t}`;
  let body: BodyInit | undefined;
  if (options.form) body = options.form;
  else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  const slowTimer = setTimeout(() => {
    wakeToastId = toast.loading('Waking up the server. The first request after a quiet period can take up to a minute.', {
      id: 'wake',
    });
  }, 5000);
  let res: Response;
  try {
    res = await fetch(url, { method: options.method ?? 'GET', headers, body, signal: options.signal });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError(0, 'NETWORK', 'Could not reach the server. Please check your connection and try again.');
  } finally {
    clearTimeout(slowTimer);
    if (wakeToastId !== undefined) {
      toast.dismiss(wakeToastId);
      wakeToastId = undefined;
    }
  }
  if (res.status === 401) {
    await supabase.auth.signOut({ scope: 'local' });
  }
  if (!res.ok) {
    let payload: { error?: { code?: string; message?: string; fields?: Record<string, string>; details?: Record<string, unknown> } } = {};
    try {
      payload = await res.json();
    } catch {
      payload = {};
    }
    throw new ApiError(
      res.status,
      payload.error?.code ?? 'ERROR',
      payload.error?.message ?? 'Something went wrong. Please try again.',
      payload.error?.fields,
      payload.error?.details,
    );
  }
  if (options.raw) return res as unknown as T;
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  get: <T>(path: string, query?: RequestOptions['query']) => request<T>(path, { query }),
  post: <T>(path: string, body?: unknown) => request<T>(path, { method: 'POST', body }),
  patch: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PATCH', body }),
  put: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PUT', body }),
  del: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
  form: <T>(path: string, form: FormData) => request<T>(path, { method: 'POST', form }),
};

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'Something went wrong. Please try again.';
}
