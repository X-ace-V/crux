// auth/adminToken.ts
// JWT sign/verify for the single-admin analytics dashboard session.
// Reuses BETTER_AUTH_SECRET (already required) so admin auth introduces no new
// env vars. Tokens carry a fixed `kind: 'admin'` claim — the entire user-auth
// JWT path uses different claim shapes, so a leaked user JWT cannot pass the
// admin verify and vice versa.

import jwt, { type SignOptions } from 'jsonwebtoken';
import { backendSecret } from '../config/env.js';

const ADMIN_TOKEN_EXPIRY: SignOptions['expiresIn'] = '7d';

interface AdminTokenClaims {
  kind: 'admin';
}

const getSecret = (): string => {
  const secret = backendSecret('BETTER_AUTH_SECRET');
  if (!secret || secret.length < 32) {
    throw new Error(
      'BETTER_AUTH_SECRET must be set to a 32+ character random string for admin auth.',
    );
  }
  return secret;
};

export const signAdminToken = (): string => {
  const claims: AdminTokenClaims = { kind: 'admin' };
  const options: SignOptions = { algorithm: 'HS256', expiresIn: ADMIN_TOKEN_EXPIRY };
  return jwt.sign(claims, getSecret(), options);
};

export const verifyAdminToken = (token: string): boolean => {
  try {
    const decoded = jwt.verify(token, getSecret(), { algorithms: ['HS256'] });
    if (typeof decoded !== 'object' || decoded === null) return false;
    return (decoded as Record<string, unknown>).kind === 'admin';
  } catch {
    return false;
  }
};
