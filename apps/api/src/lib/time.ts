export function iso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  const s = String(value).trim().replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00');
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? String(value) : d.toISOString();
}

export function isoOrNull(value: unknown): string | null {
  return value === null || value === undefined || value === '' ? null : iso(value);
}

export function dateOnly(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}
