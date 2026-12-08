import { useSyncExternalStore } from 'react';

export type ThemeMode = 'system' | 'light' | 'dark';

const KEY = 'grantly.theme';
const COLORS = { light: '#F7F8FA', dark: '#0B0F14' };
const listeners = new Set<() => void>();

function readMode(): ThemeMode {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

let mode: ThemeMode = readMode();

function resolved(m: ThemeMode): 'light' | 'dark' {
  return m === 'dark' || (m === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
}

let snapshot = `${mode}:${resolved(mode)}`;

function apply(): void {
  const r = resolved(mode);
  document.documentElement.setAttribute('data-theme', r);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', COLORS[r]);
  snapshot = `${mode}:${r}`;
  for (const l of listeners) l();
}

export function initTheme(): void {
  apply();
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (mode === 'system') apply();
  });
}

export function setTheme(next: ThemeMode): void {
  mode = next;
  try {
    if (next === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, next);
  } catch {
    return apply();
  }
  apply();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useTheme(): { mode: ThemeMode; resolved: 'light' | 'dark' } {
  const value = useSyncExternalStore(subscribe, () => snapshot);
  const [m, r] = value.split(':') as [ThemeMode, 'light' | 'dark'];
  return { mode: m, resolved: r };
}
