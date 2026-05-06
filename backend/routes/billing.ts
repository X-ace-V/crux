// routes/billing.ts
// Hosted-only billing routes. Registered from routes/hosted.ts so the local
// Electron-bundled backend never sees this file. Covers four endpoints:
//   GET  /billing/return                    — Dodo's post-checkout redirect target;
//                                             302s to /auth/callback?type=payment so
//                                             the browser lands on the unified
//                                             post-authorization screen.
//   GET  /api/billing/status                — polled by frontend, returns { paid }
//   POST /api/billing/checkout              — creates a Dodo checkout URL
//   POST /api/billing/webhooks/dodo         — Dodo fires events here (unauth, HMAC)

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { billingStatusRoute, billingPaymentsRoute } from '../payments/status.js';
import { billingCheckoutRoute } from '../payments/checkout.js';
import { billingWebhookRoute } from '../payments/webhook.js';
import { rl } from '../middleware/rateLimit.js';

// Forward Dodo's query (payment_id, status, email, subscription_id, …) onto
// /auth/callback while injecting type=payment. Doing this server-side avoids
// having to assume Dodo correctly appends params to a return_url that already
// has its own query string — the URL we hand Dodo stays parameter-less.
const billingReturnRedirect = async (
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<void> => {
  const q = (req.query as Record<string, string | undefined>) || {};
  const params = new URLSearchParams();
  params.set('type', 'payment');
  for (const [key, value] of Object.entries(q)) {
    if (key === 'type' || value === undefined || value === '') continue;
    params.set(key, String(value));
  }
  reply.redirect(`/auth/callback?${params.toString()}`);
};

export const registerBillingRoutes = (fastify: FastifyInstance): void => {
  fastify.get('/billing/return', { config: { rateLimit: rl('unauthenticated') } }, billingReturnRedirect);
  fastify.get('/api/billing/status', { config: { rateLimit: rl('read') } }, billingStatusRoute);
  fastify.get('/api/billing/payments', { config: { rateLimit: rl('read') } }, billingPaymentsRoute);
  fastify.post('/api/billing/checkout', { config: { rateLimit: rl('write') } }, billingCheckoutRoute);

  // Webhook bypasses the global auth hook (see server-hosted.ts) — the HMAC
  // IS the authentication. Rate-limit stays off so Dodo retries aren't throttled.
  fastify.post('/api/billing/webhooks/dodo', { config: { rateLimit: false } }, billingWebhookRoute);
};
