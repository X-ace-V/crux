// routes/hosted.ts
// Routes registered only by the hosted backend. Everything here depends on
// server-side secrets (OAuth client secrets, channel bot tokens), a public
// URL (OAuth callbacks, channel webhooks), or Postgres-backed state
// (better-auth sessions, ChannelLink table).
//
// The local Electron bundle MUST NOT import this file — it transitively
// pulls Prisma, better-auth, baileys, telegraf, discord.js. The esbuild
// forbidden-imports plugin enforces this at build time.

import type { FastifyInstance } from 'fastify';
import { registerAuthRoutes } from './auth/auth.js';
import { issueLocalTokenRoute } from './auth/issueLocalToken.js';
import {
  mcpOAuthStartRoute,
  mcpOAuthCallbackRoute,
  opencodeOAuthCallbackRoute,
} from './mcp/mcp.js';
import { oauthDrainRoute } from './mcp/drain.js';
import { analyticsEventsRoute, analyticsErrorsRoute } from './analytics.js';
import { registerChannelRoutes } from './channels.js';
import { registerChannelBridgeRoutes } from './channels/bridge.js';
import { registerCloudDeviceRoutes } from './auth/cloudPairing.js';
import { registerCloudRelayRoutes } from './cloud/relay.js';
import { registerPairRoutes } from './pair.js';
import { registerBillingRoutes } from './billing.js';
import { registerLandingPurchaseRoutes } from './landingPurchase.js';
import { telegramAuthEntryRoute } from './telegramAuthEntry.js';
import { authCallbackPageRoute } from './authCallbackPage.js';
import { versionPolicyRoute } from './versionPolicy.js';
import { rl } from '../middleware/rateLimit.js';

export const registerHostedRoutes = (fastify: FastifyInstance): void => {
  // Auth routes (must be registered before other routes so /api/auth/* is matched)
  registerAuthRoutes(fastify);

  // ── Local-token bridge — issues the JWT the Electron-bundled local backend verifies ──
  fastify.post('/api/local-token/issue', { config: { rateLimit: rl('write') } }, issueLocalTokenRoute);

  // ── Extension ↔ desktop pairing bridge (see routes/pair.ts) ──
  registerPairRoutes(fastify);

  // ── Version policy — public boot poll, no JWT; client compares semver itself ──
  fastify.get('/api/version-policy', { config: { rateLimit: rl('unauthenticated') } }, versionPolicyRoute);

  // ── MCP OAuth callbacks — public URLs registered with GitHub/Google, use client secrets ──
  fastify.get('/api/mcp/oauth/callback', { config: { rateLimit: rl('unauthenticated') } }, mcpOAuthCallbackRoute);
  fastify.get('/api/mcp/opencode-oauth/callback', { config: { rateLimit: rl('unauthenticated') } }, opencodeOAuthCallbackRoute);
  fastify.get('/api/mcp/:id/oauth/start', { config: { rateLimit: rl('write') } }, mcpOAuthStartRoute);

  // ── OAuth token drain — local backend opens long-poll SSE here to receive
  // freshly-issued credentials and store them encrypted in its own SQLite ──
  fastify.get('/api/mcp/oauth/drain', { config: { rateLimit: false } }, oauthDrainRoute);

  // ── Analytics ingest — local backend POSTs batched events from its
  // forwarder. Bearer JWT authenticated, rate-limit disabled (batches can
  // burst after reconnect draining the offline queue). ──
  fastify.post('/api/analytics/events', { config: { rateLimit: false } }, analyticsEventsRoute);
  fastify.post('/api/analytics/errors', { config: { rateLimit: false } }, analyticsErrorsRoute);

  // ── Channels (TG/Discord/WA bot tokens, 24/7 presence, public webhooks) ──
  registerChannelRoutes(fastify);

  // ── Channels bridge — local backend long-polls for inbound messages here
  // and POSTs replies back. Hosted bot adapters dispatch the actual wire I/O. ──
  registerChannelBridgeRoutes(fastify);

  // ── Cloud device — pairing (desktop registers, VPS container claims),
  // device-JWT refresh, and the E2E-encrypted config relay (key sync). ──
  registerCloudDeviceRoutes(fastify);

  // ── Cloud chat relay — desktop sends a prompt to its paired cloud device and
  // gets the reply back, both hops via the bridge's per-device SSE delivery. ──
  registerCloudRelayRoutes(fastify);

  // ── Billing (Dodo checkout + webhook) ──
  registerBillingRoutes(fastify);
  registerLandingPurchaseRoutes(fastify);

  // ── Browser-facing auth pages (public paths, not /api/*) ──
  // /auth/callback is the universal post-authorization landing for every flow
  // (Discord, GitHub, Notion, Telegram, email-verify, signup-continue, ...) —
  // backend-rendered so users hit a real page on api.crux.org.in without
  // needing a separate frontend deploy. /telegram-auth/:token is the entry
  // the Telegram bot's /start link points at; it does the link work and
  // redirects into the same /auth/callback success/error page as everyone else.
  fastify.get('/auth/callback', { config: { rateLimit: rl('unauthenticated') } }, authCallbackPageRoute);
  fastify.get('/telegram-auth/:token', { config: { rateLimit: rl('unauthenticated') } }, telegramAuthEntryRoute);
};
