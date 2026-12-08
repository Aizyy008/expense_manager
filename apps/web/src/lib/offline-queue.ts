import { useSyncExternalStore } from 'react';
import type { Expense } from '@grantly/shared';
import { api, ApiError } from './api';

export interface QueuedExpense {
  id: string;
  createdAt: string;
  ownerId: string;
  fields: Record<string, string>;
  files: { name: string; type: string; blob: Blob }[];
  summary: { title: string; amount: string; currency: string; grantName: string };
  state: 'pending' | 'uploading' | 'failed';
  error: string | null;
  attempts: number;
}

const DB = 'grantly-offline';
const STORE = 'outbox';
const listeners = new Set<() => void>();
let items: QueuedExpense[] = [];
let running = false;
let onUploaded: ((e: Expense) => void) | null = null;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  } finally {
    db.close();
  }
}

function emit() {
  for (const l of listeners) l();
}

async function reload(): Promise<void> {
  try {
    const all = await tx<QueuedExpense[]>('readonly', (s) => s.getAll() as IDBRequest<QueuedExpense[]>);
    items = all.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } catch {
    items = [];
  }
  emit();
}

async function put(item: QueuedExpense): Promise<void> {
  await tx('readwrite', (s) => s.put(item));
  await reload();
}

export async function removeQueued(id: string): Promise<void> {
  await tx('readwrite', (s) => s.delete(id));
  await reload();
}

export async function enqueueExpense(item: Omit<QueuedExpense, 'createdAt' | 'state' | 'error' | 'attempts'>): Promise<void> {
  await put({ ...item, createdAt: new Date().toISOString(), state: 'pending', error: null, attempts: 0 });
}

export function isNetworkError(err: unknown): boolean {
  return (err instanceof ApiError && err.status === 0) || (typeof navigator !== 'undefined' && navigator.onLine === false);
}

export async function flushQueue(ownerId: string): Promise<void> {
  if (running || !navigator.onLine) return;
  running = true;
  try {
    await reload();
    for (const item of items.filter((i) => i.ownerId === ownerId && i.state !== 'failed')) {
      await put({ ...item, state: 'uploading' });
      const fd = new FormData();
      for (const [k, v] of Object.entries(item.fields)) fd.append(k, v);
      for (const f of item.files) fd.append('receipts', new File([f.blob], f.name, { type: f.type }), f.name);
      try {
        const saved = await api.form<Expense>('/expenses', fd);
        await removeQueued(item.id);
        onUploaded?.(saved);
      } catch (err) {
        if (isNetworkError(err)) {
          await put({ ...item, state: 'pending', attempts: item.attempts + 1 });
          break;
        }
        await put({ ...item, state: 'failed', error: err instanceof Error ? err.message : 'Upload failed', attempts: item.attempts + 1 });
      }
    }
  } finally {
    running = false;
  }
}

export async function retryQueued(id: string, ownerId: string): Promise<void> {
  const item = items.find((i) => i.id === id);
  if (!item) return;
  await put({ ...item, state: 'pending', error: null });
  await flushQueue(ownerId);
}

export function startQueue(ownerId: string, uploaded: (e: Expense) => void): () => void {
  onUploaded = uploaded;
  void reload().then(() => flushQueue(ownerId));
  const online = () => void flushQueue(ownerId);
  window.addEventListener('online', online);
  const timer = window.setInterval(() => {
    if (items.some((i) => i.ownerId === ownerId && i.state === 'pending')) void flushQueue(ownerId);
  }, 30_000);
  return () => {
    window.removeEventListener('online', online);
    window.clearInterval(timer);
    onUploaded = null;
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useQueuedExpenses(ownerId: string | undefined): QueuedExpense[] {
  const all = useSyncExternalStore(subscribe, () => items);
  return ownerId ? all.filter((i) => i.ownerId === ownerId) : [];
}
