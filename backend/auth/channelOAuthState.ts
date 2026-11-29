// auth/channelOAuthState.ts
// Tamper-proof `state` for channel OAuth round-trips (Discord, etc.).
//
// The state binds the OAuth callback to the Crux user who *started* the flow.
// Signing it with BETTER_AUTH_SECRET is what stops a forged-state attack: an
// attacker cannot mint a state carrying a victim's userId, so they cannot
// bind their own provider account to someone else's Crux account.
//
// Mirrors auth/adminToken.ts — same lib, same secret, distinct `kind` claim so
// a leaked user/admin JWT can never pass channel-state verification.

import jwt, { type SignOptions } from 'jsonwebtoken';
import { backendSecret } from '../config/env.js';

const CHANNEL_OAUTH_STATE_EXPIRY: SignOptions['expiresIn'] = '10m';
const CHANNEL_OAUTH_STATE_KIND = 'channel_oauth' as const;

interface ChannelOAuthStateClaims {
  kind: typeof CHANNEL_OAUTH_STATE_KIND;
  userId: string;
}

const getSecret = (): string => {
  const secret = backendSecret('BETTER_AUTH_SECRET');
  if (!secret || secret.length < 32) {
    throw new Error(
      'BETTER_AUTH_SECRET must be set to a 32+ character random string for channel OAuth state.',
    );
  }
  return secret;
};

export const signChannelOAuthState = (userId: string): string => {
  const claims: ChannelOAuthStateClaims = { kind: CHANNEL_OAUTH_STATE_KIND, userId };
  const options: SignOptions = { algorithm: 'HS256', expiresIn: CHANNEL_OAUTH_STATE_EXPIRY };
  return jwt.sign(claims, getSecret(), options);
};

// Returns the originating userId, or null if the state is forged, tampered, or expired.
export const verifyChannelOAuthState = (state: string): string | null => {
  try {
    const decoded = jwt.verify(state, getSecret(), { algorithms: ['HS256'] });
    if (typeof decoded !== 'object' || decoded === null) return null;
    const claims = decoded as Record<string, unknown>;
    if (claims.kind !== CHANNEL_OAUTH_STATE_KIND) return null;
    return typeof claims.userId === 'string' ? claims.userId : null;
  } catch {
    return null;
  }
};
