// auth/jwtKeys.ts
// JWT sign/verify for the local-token bridge between hosted and local backends.
//
// Hosted signs a JWT with HOSTED_JWT_SECRET after a user logs in via
// better-auth. The local Electron-bundled backend verifies the same secret
// (baked into the build at release time) so it can authenticate requests
// without hitting Postgres on every call.
//
// Algorithm: HS256 (symmetric). Simpler than RS256 — one secret,
// no key rotation. Trade-off: the secret IS in the local bundle, so a
// motivated user can extract it and forge tokens for their own install.
// Since the local backend only serves localhost and only its own files,
// the impact of a forged token is limited to "user uses their own app".
// If we later need hard isolation between user accounts on the same
// machine we'll move to RS256 with the public key local-side.

import jwt, { type SignOptions } from 'jsonwebtoken';

const DEFAULT_EXPIRY: SignOptions['expiresIn'] = '90d';

export interface LocalTokenClaims {
  userId: string;
  slug: string;
  // Reserved for future expansion:
  //   tier?: 'free' | 'paid';             // C26 license gate
  //   licenseExpiry?: number;             // Unix timestamp
}

const getSecret = (): string => {
  const secret = process.env.HOSTED_JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error(
      'HOSTED_JWT_SECRET must be set to a 32+ character random string. ' +
      'Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"',
    );
  }
  return secret;
};

/**
 * Issue a JWT for the local backend to trust. Default expiry 90 days.
 * Throws if HOSTED_JWT_SECRET is missing.
 */
export const signLocalToken = (
  claims: LocalTokenClaims,
  expiresIn: SignOptions['expiresIn'] = DEFAULT_EXPIRY,
): string => {
  const options: SignOptions = { algorithm: 'HS256', expiresIn };
  return jwt.sign(claims, getSecret(), options);
};

/**
 * Verify a JWT and return the decoded claims. Returns null on any failure
 * (bad signature, expired, malformed) — callers should 401 without leaking
 * which specific validation failed.
 */
export const verifyLocalToken = (token: string): LocalTokenClaims | null => {
  try {
    const decoded = jwt.verify(token, getSecret(), { algorithms: ['HS256'] });
    if (typeof decoded !== 'object' || decoded === null) return null;
    const { userId, slug } = decoded as Record<string, unknown>;
    if (typeof userId !== 'string' || typeof slug !== 'string') return null;
    return { userId, slug };
  } catch {
    return null;
  }
};
