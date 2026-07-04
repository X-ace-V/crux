// payments/dodoClient.ts
// Thin REST client for DodoPayments. We avoid installing the `dodopayments`
// SDK to keep the hosted bundle small — the API surface we need is three
// endpoints (create checkout, get order, list orders) and one webhook-signature
// verifier, all trivial with fetch + crypto.
//
// Dodo has two environments:
//   - test  → https://test.dodopayments.com/   (test-mode API key)
//   - live  → https://live.dodopayments.com/   (live API key)
// The caller flips via DODO_MODE env. DODO_API_KEY and DODO_WEBHOOK_SECRET
// must match the chosen mode — they are environment-specific, not shared.
//
// ── Dev vs prod gating ──
// Dodo is only called when NODE_ENV=production. In development the checkout
// route auto-stubs (instantly marks the user paid) and webhooks are never
// hit because no checkout session ever gets created. This is a hard gate —
// there is no env flag that can turn Dodo on in dev. To test the real Dodo
// flow locally, run the backend with NODE_ENV=production (see the dev:prod
// script) and expose it via ngrok.

import crypto from 'node:crypto';
import { createLogger } from '../utils/logger.js';

const log = createLogger('DODO');

const DODO_TEST_BASE = 'https://test.dodopayments.com';
const DODO_LIVE_BASE = 'https://live.dodopayments.com';

/**
 * True iff the Dodo integration should be exercised. Single source of truth —
 * both checkout.ts and webhook.ts key off this. Changing the rule (e.g.
 * enabling in staging) only happens here.
 */
export const isDodoEnabled = (): boolean => process.env.NODE_ENV === 'production';

export const getDodoBaseUrl = (): string => {
  const mode = process.env.DODO_MODE ?? 'test';
  return mode === 'live' ? DODO_LIVE_BASE : DODO_TEST_BASE;
};

const getApiKey = (): string => {
  const key = process.env.DODO_API_KEY;
  if (!key) {
    throw new Error('DODO_API_KEY is not set - add it to .env or enable PAYMENTS_DEV_STUB=true for local testing');
  }
  return key;
};

const getWebhookSecret = (): string => {
  const secret = process.env.DODO_WEBHOOK_SECRET;
  if (!secret) {
    throw new Error('DODO_WEBHOOK_SECRET is not set - copy it from the Dodo dashboard after creating the webhook endpoint');
  }
  return secret;
};

export interface DodoCheckoutInput {
  productId: string;
  customerEmail: string;
  customerName?: string;
  // Metadata round-trips through Dodo back to the webhook payload — we use it
  // to attribute the resulting order to a Crux user without trusting the
  // frontend's claim about who's paying.
  metadata: Record<string, string>;
  // Where to send the customer after payment. Frontend renders a success
  // screen that polls /api/billing/status until the webhook lands.
  returnUrl: string;
}

export interface DodoCheckoutSession {
  checkoutUrl: string;
  paymentId: string;
}

export const createDodoCheckoutSession = async (input: DodoCheckoutInput): Promise<DodoCheckoutSession> => {
  const base = getDodoBaseUrl();
  // Dodo requires a `billing` object for tax/MoR compliance. For hosted
  // checkout (payment_link: true) the user fills in the real address on
  // Dodo's page — our placeholders are just to satisfy the schema, and
  // country=US is a safe default that gets overridden at checkout.
  const body = {
    product_cart: [{ product_id: input.productId, quantity: 1 }],
    customer: { email: input.customerEmail, name: input.customerName ?? input.customerEmail },
    billing: {
      city: '',
      country: 'US',
      state: '',
      street: '',
      zipcode: '',
    },
    payment_link: true,
    return_url: input.returnUrl,
    metadata: input.metadata,
  };

  const res = await fetch(`${base}/payments`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${getApiKey()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    log.error(`Dodo checkout creation failed: ${res.status} ${text}`);
    throw new Error(`Dodo API returned ${res.status}`);
  }

  const json = await res.json() as { payment_link?: string; payment_id?: string };
  if (!json.payment_link || !json.payment_id) {
    throw new Error('Dodo response missing payment_link or payment_id');
  }
  return { checkoutUrl: json.payment_link, paymentId: json.payment_id };
};

// Dodo uses Svix for webhook delivery. Svix signatures are:
//   header: webhook-signature = "v1,<base64 hmac>"   (may contain multiple space-sep entries)
//   message: `${id}.${timestamp}.${rawBody}`
//   hmac: HMAC-SHA256(secret-bytes, message)
// We re-derive and compare against every v1 entry with a constant-time compare.
//
// Replay protection: reject if timestamp is more than 5 minutes off from now.
const REPLAY_WINDOW_SECONDS = 5 * 60;

export interface VerifyWebhookInput {
  id: string;
  timestamp: string;
  signatureHeader: string;
  rawBody: string;
}

export const verifyDodoWebhookSignature = (input: VerifyWebhookInput): boolean => {
  const { id, timestamp, signatureHeader, rawBody } = input;

  const ts = Number.parseInt(timestamp, 10);
  if (!Number.isFinite(ts)) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - ts) > REPLAY_WINDOW_SECONDS) {
    log.warn(`Webhook timestamp outside replay window: ${ts} vs ${nowSec}`);
    return false;
  }

  const secretRaw = getWebhookSecret();
  // Svix secrets are prefixed with "whsec_" followed by a base64 payload.
  const secretB64 = secretRaw.startsWith('whsec_') ? secretRaw.slice('whsec_'.length) : secretRaw;
  let secretBytes: Buffer;
  try {
    secretBytes = Buffer.from(secretB64, 'base64');
  } catch {
    log.error('DODO_WEBHOOK_SECRET is not valid base64');
    return false;
  }

  const message = `${id}.${timestamp}.${rawBody}`;
  const expected = crypto.createHmac('sha256', secretBytes).update(message).digest('base64');

  // Signature header may contain multiple versions: "v1,<sig1> v1,<sig2>"
  const entries = signatureHeader.split(' ').filter((s) => s.startsWith('v1,'));
  for (const entry of entries) {
    const sig = entry.slice('v1,'.length);
    if (sig.length !== expected.length) continue;
    if (crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
      return true;
    }
  }
  return false;
};
