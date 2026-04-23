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
  // Crux Pro entitlement — set from User.paidAt at issue time. The local
  // Electron-bundled backend reads this to gate /api/chat etc. without
  // needing a DB round-trip on every request. When a user pays, the
  // frontend re-issues the JWT so this flips from false → true.
  paid: boolean;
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
    const { userId, slug, paid } = decoded as Record<string, unknown>;
    if (typeof userId !== 'string' || typeof slug !== 'string') return null;
    // Older tokens (issued before the paid claim existed) default to false —
    // users must re-login or re-issue to unlock. Safe default: deny.
    return { userId, slug, paid: paid === true };
  } catch {
    return null;
  }
};
