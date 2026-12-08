export function normalizeDatabaseUrl(input: string): string {
  const value = input.trim().replace(/^["']|["']$/g, '');
  const match = /^(postgres(?:ql)?:\/\/)([^:/@]+):(.*)@([^@/]+(?::\d+)?\/.*)$/s.exec(value);
  if (!match) return value;
  const [, scheme, user, password, rest] = match;
  let decoded = password!;
  try {
    decoded = decodeURIComponent(password!);
  } catch {
    decoded = password!;
  }
  return `${scheme}${user}:${encodeURIComponent(decoded)}@${rest}`;
}
