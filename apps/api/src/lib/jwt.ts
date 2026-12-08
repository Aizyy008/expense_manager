import { createRemoteJWKSet, jwtVerify } from 'jose';
import { unauthorized } from './errors';
import type { TokenClaims } from './context';

export function createJwtVerifier(supabaseUrl: string): (token: string) => Promise<TokenClaims> {
  const issuer = `${supabaseUrl.replace(/\/$/, '')}/auth/v1`;
  const jwks = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`), {
    cacheMaxAge: 10 * 60 * 1000,
    cooldownDuration: 30 * 1000,
  });
  return async (token: string) => {
    try {
      const { payload } = await jwtVerify(token, jwks, {
        issuer,
        audience: 'authenticated',
        algorithms: ['ES256', 'RS256'],
      });
      if (!payload.sub) throw unauthorized();
      return { sub: payload.sub, email: typeof payload.email === 'string' ? payload.email : undefined };
    } catch {
      throw unauthorized('Your session has expired. Please sign in again.');
    }
  };
}
