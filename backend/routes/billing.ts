// routes/billing.ts
// Hosted-only billing routes. Registered from routes/hosted.ts so the local
// Electron-bundled backend never sees this file. Covers three endpoints:
//   GET  /api/billing/status                — polled by frontend, returns { paid }
//   POST /api/billing/checkout              — creates a Dodo checkout URL
//   POST /api/billing/webhooks/dodo         — Dodo fires events here (unauth, HMAC)

import type { FastifyInstance } from 'fastify';
import { billingStatusRoute, billingPaymentsRoute } from '../payments/status.js';
import { billingCheckoutRoute } from '../payments/checkout.js';
import { billingWebhookRoute } from '../payments/webhook.js';
import { rl } from '../middleware/rateLimit.js';

export const registerBillingRoutes = (fastify: FastifyInstance): void => {
  fastify.get('/api/billing/status', { config: { rateLimit: rl('read') } }, billingStatusRoute);
  fastify.get('/api/billing/payments', { config: { rateLimit: rl('read') } }, billingPaymentsRoute);
  fastify.post('/api/billing/checkout', { config: { rateLimit: rl('write') } }, billingCheckoutRoute);

  // Webhook bypasses the global auth hook (see server-hosted.ts) — the HMAC
  // IS the authentication. Rate-limit stays off so Dodo retries aren't throttled.
  fastify.post('/api/billing/webhooks/dodo', { config: { rateLimit: false } }, billingWebhookRoute);
};
