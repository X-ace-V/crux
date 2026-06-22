// middleware/rateLimit.ts
// Centralized rate-limit configuration for all API routes.
//
// Two layers:
//   1. Global plugin default (60 req/min per IP) — catches DDoS / brute-force
//   2. Per-route overrides  (tighter limits on expensive endpoints)
//
// Key strategy:
//   • Authenticated routes → keyed by userId  (fair per-user limits)
//   • Unauthenticated routes → keyed by IP     (only defense available)

import type { FastifyRequest } from 'fastify';
import type { RateLimitOptions } from '@fastify/rate-limit';

// ── Tier Definitions ──

/** Global default — applied to every route unless overridden */
export const GLOBAL_RATE_LIMIT = {
  max: 300,
  timeWindow: '1 minute',
};

// Limits are tuned for a single heavy interactive user (authenticated routes
// are keyed by userId, so these are per-account, not shared across a NAT).
// They give real usage generous headroom while still capping abuse per account.
const TIERS = {
  /** Auth endpoints: sign-up, sign-in, OAuth (keyed by IP). Kept tighter to
   *  blunt credential stuffing, but loose enough for OAuth retries + typos. */
  auth:            { max: 20,  timeWindow: '1 minute' },
  /** Process-spawning: start-session, init, resume. Raised so opening/switching
   *  several chats (each resumes) doesn't 429 under normal use. */
  heavy:           { max: 30,  timeWindow: '1 minute' },
  /** Chat / cancel — LLM calls are expensive, but allow bursts (regenerate,
   *  variants, quick follow-ups). */
  chat:            { max: 40,  timeWindow: '1 minute' },
  /** File / skill uploads, audio transcription */
  upload:          { max: 30,  timeWindow: '1 minute' },
  /** Image proxy — a single page can pull many inline images */
  proxy:           { max: 120, timeWindow: '1 minute' },
  /** All authenticated read endpoints (GET). App-open fans out many GETs and
   *  several background polls run, so this needs real room. */
  read:            { max: 300, timeWindow: '1 minute' },
  /** All authenticated write endpoints (POST/PUT/PATCH/DELETE) */
  write:           { max: 100, timeWindow: '1 minute' },
  /** Unauthenticated endpoints: channels, OAuth callbacks (keyed by IP) */
  unauthenticated: { max: 40,  timeWindow: '1 minute' },
  /** Polling endpoints (QR codes, status checks) — high frequency expected */
  polling:         { max: 240, timeWindow: '1 minute' },
} as const;

export type RateLimitTier = keyof typeof TIERS;

// ── Key Generator ──

/**
 * Uses userId for authenticated requests to prevent one bad actor from exhausting
 * limits for everyone behind the same NAT. Falls back to IP for unauthenticated.
 */
export const rateLimitKeyGenerator = (req: FastifyRequest): string => {
  const userId = (req as any).authUser?.id;
  return userId || req.ip;
};

// ── Route-Level Config Helper ──

/**
 * Usage: `{ config: { rateLimit: rl('chat') } }` in route options.
 */
export const rl = (tier: RateLimitTier): RateLimitOptions => {
  return {
    max: TIERS[tier].max,
    timeWindow: TIERS[tier].timeWindow,
    keyGenerator: rateLimitKeyGenerator,
  };
};

// ── SSE Connection Limiter ──

const MAX_SSE_PER_IP = 20;
const sseConnections = new Map<string, number>();

/**
 * Returns false if IP is at capacity. Increments counter on success —
 * caller must pair with releaseSSESlot on disconnect.
 */
export const acquireSSESlot = (ip: string): boolean => {
  const current = sseConnections.get(ip) || 0;
  if (current >= MAX_SSE_PER_IP) return false;
  sseConnections.set(ip, current + 1);
  return true;
};

export const releaseSSESlot = (ip: string): void => {
  const current = sseConnections.get(ip) || 0;
  if (current <= 1) {
    sseConnections.delete(ip);
  } else {
    sseConnections.set(ip, current - 1);
  }
};
