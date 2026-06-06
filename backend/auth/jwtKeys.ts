// auth/jwtKeys.ts
// JWT sign/verify for the local-token bridge between hosted and local backends.
//
// Hosted signs a JWT with the RS256 PRIVATE key after a user logs in via
// better-auth. The local Electron-bundled backend verifies with the RS256
// PUBLIC key (baked into the build at release time) so it can authenticate
// requests without hitting Postgres on every call.
//
// Algorithm: RS256 (asymmetric).
//   - Private key (HOSTED_JWT_PRIVATE_KEY): lives ONLY in the hosted env.
//     Never ships in any installer. Used by signLocalToken().
//   - Public key (HOSTED_JWT_PUBLIC_KEY): baked into the shipped local bundle
//     (server.jsc) via esbuild define. Safe to expose — it can only VERIFY a
//     signature, never forge one. Used by verifyLocalToken().
//
// This replaces the previous HS256 design, where the single shared secret was
// extractable from the shipped bundle and could be used to forge tokens for
// any user. With RS256, extracting the public key from the bundle is useless.
//
// Keys are stored base64-encoded (of the PEM) in env vars — single-line,
// avoids newline-handling issues across build .env files and Render env vars.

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
  // Which device this token was issued for. 'cloud' tokens come only from
  // the pairing-claim flow (routes/auth/cloudPairing.ts); everything issued
  // by /api/local-token/issue is a desktop token. Tokens minted before this
  // claim existed have it undefined — verify defaults those to 'desktop',
  // so every already-shipped install keeps working unchanged. Hosted uses
  // this to tag bridge subscribers (desktop vs cloud) for routing/failover.
  device?: 'desktop' | 'cloud';
}

// Decode a base64-encoded PEM from the environment into a usable PEM string.
const decodePem = (b64: string): string => Buffer.from(b64, 'base64').toString('utf8');

const getPrivateKey = (): string => {
  const b64 = process.env.HOSTED_JWT_PRIVATE_KEY;
  if (!b64 || b64.length < 100) {
    throw new Error(
      'HOSTED_JWT_PRIVATE_KEY (base64 PEM, RS256) must be set on the hosted backend. ' +
      'Generate a keypair with scripts/gen-jwt-keys (see backend/jwt-keys.SECRET.local.txt).',
    );
  }
  return decodePem(b64);
};

const getPublicKey = (): string => {
  const b64 = process.env.HOSTED_JWT_PUBLIC_KEY;
  if (!b64 || b64.length < 100) {
    throw new Error(
      'HOSTED_JWT_PUBLIC_KEY (base64 PEM, RS256) is missing. On the hosted backend set the ' +
      'env var; in the local bundle it is baked in at build time via esbuild define.',
    );
  }
  return decodePem(b64);
};

/**
 * Issue a JWT for the local backend to trust. Default expiry 90 days.
 * Hosted-only — requires the private key. Throws if it is missing.
 */
export const signLocalToken = (
  claims: LocalTokenClaims,
  expiresIn: SignOptions['expiresIn'] = DEFAULT_EXPIRY,
): string => {
  const options: SignOptions = { algorithm: 'RS256', expiresIn };
  return jwt.sign(claims, getPrivateKey(), options);
};

/**
 * Verify a JWT and return the decoded claims. Returns null on any failure
 * (bad signature, expired, malformed) — callers should 401 without leaking
 * which specific validation failed. Verifies with the public key only.
 */
export const verifyLocalToken = (token: string): LocalTokenClaims | null => {
  try {
    const decoded = jwt.verify(token, getPublicKey(), { algorithms: ['RS256'] });
    if (typeof decoded !== 'object' || decoded === null) return null;
    const { userId, slug, paid, device } = decoded as Record<string, unknown>;
    if (typeof userId !== 'string' || typeof slug !== 'string') return null;
    // Older tokens (issued before the paid claim existed) default to false —
    // users must re-login or re-issue to unlock. Safe default: deny.
    // Older tokens also predate the device claim — those are all desktop.
    return { userId, slug, paid: paid === true, device: device === 'cloud' ? 'cloud' : 'desktop' };
  } catch {
    return null;
  }
};
