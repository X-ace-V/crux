import type { FastifyInstance, FastifyRequest } from 'fastify';
import crypto from 'node:crypto';
import { prisma } from '../lib/prisma.js';
import { rl } from '../middleware/rateLimit.js';
import { sendPurchaseOtpEmail } from '../services/email/mailer.js';
import { recordAndSendPurchaseConfirmation } from '../services/email/purchaseConfirmation.js';
import { sha256 } from '../services/otp/core.js';
import { storeOtp, verifyOtp } from '../services/otp/verification.js';
import { createDodoCheckoutSession, isDodoEnabled } from '../payments/dodoClient.js';
import {
  applyLandingPaymentSucceeded,
  normalizePurchaseEmail,
} from '../payments/prepaidPurchase.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('LANDING-PURCHASE');

const LANDING_PURCHASE_PREFIX = 'landing-purchase:';
const OTP_EXPIRY_MINUTES = 5;
const MAX_OTP_ATTEMPTS = 5;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const firstHeaderValue = (value: string | string[] | undefined): string | undefined => {
  if (Array.isArray(value)) return value[0];
  return value?.split(',')[0]?.trim();
};

const getPublicBackendOrigin = (req: FastifyRequest): string => {
  const explicit =
    process.env.BACKEND_PUBLIC_URL ||
    process.env.PUBLIC_BACKEND_URL ||
    process.env.PUBLIC_BASE_URL ||
    process.env.BACKEND_URL ||
    process.env.RENDER_EXTERNAL_URL;
  if (explicit) return explicit.replace(/\/$/, '');

  const host = firstHeaderValue(req.headers['x-forwarded-host']) || req.headers.host;
  if (host) {
    const forwardedProto = firstHeaderValue(req.headers['x-forwarded-proto']);
    const socketEncrypted = (req.raw.socket as { encrypted?: boolean } | undefined)?.encrypted === true;
    const proto = forwardedProto || (socketEncrypted ? 'https' : 'http');
    return `${proto}://${host}`.replace(/\/$/, '');
  }

  return 'https://api.crux.org.in';
};

const getLandingPageUrl = (): string => {
  const raw = process.env.LANDING_PAGE_URL ?? '';
  // LANDING_PAGE_URL may be a single URL or a comma-separated list (e.g.
  // localhost + qunt.in). A redirect needs exactly ONE target, so we pick the
  // first non-localhost origin (the public site) and fall back to the first
  // entry. Trailing slashes are stripped so the appended `/?...#download` stays
  // clean.
  const candidates = raw
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const isLoopback = (u: string): boolean =>
    /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(u);
  return candidates.find((u) => !isLoopback(u)) ?? candidates[0] ?? '';
};

const verificationIdentifier = (email: string): string => `${LANDING_PURCHASE_PREFIX}${email}`;

const sendPurchaseCode = async (email: string): Promise<void> => {
  const otp = await storeOtp(verificationIdentifier(email), OTP_EXPIRY_MINUTES);
  await sendPurchaseOtpEmail(email, otp);
};

const consumePurchaseCode = (email: string, otp: string): Promise<boolean> =>
  verifyOtp(verificationIdentifier(email), otp, MAX_OTP_ATTEMPTS, true);

// Whether this email already owns Crux. Returns a plain boolean so callers can
// branch server-side WITHOUT emitting a distinguishable response — a dedicated
// 409 ALREADY_PAID here would be an email-enumeration oracle. Prior ownership is
// only ever revealed to a caller that has proven inbox control via a valid OTP.
const hasExistingPurchase = async (email: string): Promise<boolean> => {
  const [user, prepaid] = await Promise.all([
    prisma.user.findUnique({
      where: { email },
      select: { paidAt: true },
    }),
    prisma.prepaidPurchase.findUnique({
      where: { email },
      select: { status: true },
    }),
  ]);

  return Boolean(user?.paidAt || prepaid?.status === 'paid' || prepaid?.status === 'claimed');
};

// A status poll must be scoped to the caller that created the checkout, so
// arbitrary order ids can't be probed via the unauthenticated /status route.
// On successful OTP verification we mint a random, per-paymentId token, hand it
// back to that caller only, and require it to read status. Reuses the
// Verification table (reused, not consumed — polling needs it repeatedly).
const STATUS_TOKEN_EXPIRY_MINUTES = 60;
const statusTokenIdentifier = (paymentId: string): string =>
  `landing-purchase-status:${paymentId}`;

const issueStatusToken = async (paymentId: string): Promise<string> => {
  const token = crypto.randomBytes(24).toString('hex');
  await prisma.verification.deleteMany({
    where: { identifier: statusTokenIdentifier(paymentId) },
  });
  await prisma.verification.create({
    data: {
      identifier: statusTokenIdentifier(paymentId),
      value: sha256(token),
      expiresAt: new Date(Date.now() + STATUS_TOKEN_EXPIRY_MINUTES * 60 * 1000),
    },
  });
  return token;
};

const verifyStatusToken = async (paymentId: string, token: string): Promise<boolean> => {
  const record = await prisma.verification.findFirst({
    where: {
      identifier: statusTokenIdentifier(paymentId),
      expiresAt: { gt: new Date() },
    },
  });
  if (!record) return false;
  const expected = Buffer.from(record.value);
  const actual = Buffer.from(sha256(token));
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
};

export const registerLandingPurchaseRoutes = (fastify: FastifyInstance): void => {
  fastify.post<{ Body: { email?: string } }>(
    '/api/landing/purchase/start',
    { config: { rateLimit: rl('auth') } },
    async (request, reply) => {
      const rawEmail = request.body?.email;
      if (!rawEmail || typeof rawEmail !== 'string' || !EMAIL_RE.test(rawEmail.trim())) {
        return reply.status(400).send({ message: 'A valid email is required' });
      }

      const email = normalizePurchaseEmail(rawEmail);
      // No already-paid short-circuit here: every valid email gets an OTP and
      // the same response, so /start reveals nothing about prior ownership.
      // Ownership is enforced after OTP verification in /verify instead.

      try {
        await sendPurchaseCode(email);
        reply.send({ email, verificationRequired: true });
      } catch (err) {
        log.error(`Failed to send purchase OTP for ${email}:`, (err as Error)?.message || err);
        reply.status(500).send({ message: 'Failed to send verification code' });
      }
    },
  );

  fastify.post<{ Body: { email?: string; otp?: string } }>(
    '/api/landing/purchase/verify',
    { config: { rateLimit: rl('auth') } },
    async (request, reply) => {
      const rawEmail = request.body?.email;
      const rawOtp = request.body?.otp;
      if (!rawEmail || typeof rawEmail !== 'string' || !EMAIL_RE.test(rawEmail.trim())) {
        return reply.status(400).send({ message: 'A valid email is required' });
      }
      if (!rawOtp || typeof rawOtp !== 'string' || !/^\d{6}$/.test(rawOtp.trim())) {
        return reply.status(400).send({ message: 'Invalid verification code' });
      }

      const email = normalizePurchaseEmail(rawEmail);

      const verified = await consumePurchaseCode(email, rawOtp.trim());
      if (!verified) {
        return reply.status(400).send({ message: 'Invalid or expired verification code' });
      }

      // Ownership is checked only AFTER a valid OTP, so it can never act as an
      // enumeration oracle for callers who don't control the inbox. The real
      // owner gets a clear (idempotent) signal instead of a second checkout.
      if (await hasExistingPurchase(email)) {
        return reply.send({ paid: true, alreadyOwned: true });
      }

      if (!isDodoEnabled()) {
        const paymentId = `dev_landing_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
        await prisma.$transaction(async (tx) => {
          await applyLandingPaymentSucceeded(tx, {
            email,
            paymentId,
            amount: 0,
            currency: 'USD',
            rawEvent: { devStub: true, source: 'landing' },
          });
        });
        // Send the confirmation after the payment tx commits. Fire-and-forget;
        // never throws, leaves a retryable row on failure. (Dev stub has no
        // invoice link.)
        void recordAndSendPurchaseConfirmation({ paymentId, email, invoiceUrl: null });
        const statusToken = await issueStatusToken(paymentId);
        reply.send({ devPaid: true, paid: true, paymentId, statusToken });
        return;
      }

      // Pre-launch waitlist members get the discounted product. The lookup keys
      // on the email we just OTP-verified, so the price tier is decided entirely
      // server-side — the client can't influence which product it pays for.
      const onWaitlist = await prisma.waitlist.findUnique({
        where: { email },
        select: { email: true },
      });

      const standardProductId = process.env.DODO_PRODUCT_ID;
      const waitlistProductId = process.env.DODO_WAITLIST_PRODUCT_ID;
      // Fall back to standard if the waitlist product isn't configured, so a
      // missing env var degrades to full price instead of blocking the sale.
      const productId = onWaitlist ? (waitlistProductId || standardProductId) : standardProductId;

      if (!productId) {
        log.error('DODO_PRODUCT_ID not set - cannot create landing checkout session');
        return reply.status(500).send({ error: 'Payments not configured' });
      }
      if (onWaitlist) {
        log.info(
          waitlistProductId
            ? `Landing checkout for waitlist email ${email} — discounted tier`
            : `Waitlist email ${email} but DODO_WAITLIST_PRODUCT_ID unset — charging standard price`,
        );
      }

      try {
        const session = await createDodoCheckoutSession({
          productId,
          customerEmail: email,
          metadata: {
            source: 'landing',
            landingEmail: email,
            tier: onWaitlist ? 'waitlist' : 'standard',
          },
          returnUrl: `${getPublicBackendOrigin(request)}/landing/purchase/return`,
        });

        await prisma.prepaidPurchase.upsert({
          where: { email },
          create: {
            email,
            checkoutSessionId: session.sessionId,
            status: 'checkout_created',
          },
          update: {
            checkoutSessionId: session.sessionId,
            // A retry after a failed attempt must not keep pointing at the
            // dead payment — the success webhook fills in the new payment id.
            dodoPaymentId: null,
            status: 'checkout_created',
          },
        });

        // The response field keeps its `paymentId` name for the frontend
        // contract, but with checkout sessions it carries the session id —
        // the only id that exists before the buyer pays. The status token is
        // bound to it, and /status resolves it against either column.
        const statusToken = await issueStatusToken(session.sessionId);
        log.info(`Created landing checkout for ${email} (sessionId=${session.sessionId})`);
        reply.send({ checkoutUrl: session.checkoutUrl, paymentId: session.sessionId, statusToken });
      } catch (err) {
        log.error('Landing checkout creation failed:', (err as Error)?.message || err);
        reply.status(502).send({ error: 'Could not create checkout session' });
      }
    },
  );

  fastify.get<{ Querystring: { paymentId?: string; payment_id?: string; statusToken?: string; status_token?: string } }>(
    '/api/landing/purchase/status',
    { config: { rateLimit: rl('polling') } },
    async (request, reply) => {
      const paymentId = request.query.paymentId || request.query.payment_id;
      if (!paymentId || typeof paymentId !== 'string') {
        return reply.status(400).send({ message: 'paymentId is required' });
      }

      // Caller-scoped: only the OTP-verified caller that created this checkout
      // holds the status token issued by /verify. Without a matching token we
      // refuse to confirm the order even exists, so arbitrary/other order ids
      // can't be probed for their paid/status.
      const statusToken = request.query.statusToken || request.query.status_token;
      if (
        !statusToken ||
        typeof statusToken !== 'string' ||
        !(await verifyStatusToken(paymentId, statusToken))
      ) {
        return reply.status(404).send({ message: 'Not found' });
      }

      // The polled id is the checkout-session id for session-era purchases
      // (and the payment id for legacy in-flight ones), so the prepaid row is
      // matched on either column. The row keeps its session id after the
      // webhook records the real payment id, so the same poll works across
      // the whole lifecycle.
      const [payment, prepaid] = await Promise.all([
        prisma.payment.findUnique({
          where: { dodoOrderId: paymentId },
          select: { status: true },
        }),
        prisma.prepaidPurchase.findFirst({
          where: {
            OR: [{ dodoPaymentId: paymentId }, { checkoutSessionId: paymentId }],
          },
          select: { status: true },
        }),
      ]);

      const status = payment?.status || prepaid?.status || 'pending';
      reply.send({
        paymentId,
        status,
        paid: status === 'paid' || status === 'claimed',
      });
    },
  );

  fastify.get(
    '/landing/purchase/return',
    { config: { rateLimit: rl('unauthenticated') } },
    async (request, reply) => {
      const q = (request.query as Record<string, string | undefined>) || {};
      const params = new URLSearchParams();
      params.set('purchase', 'return');
      for (const [key, value] of Object.entries(q)) {
        if (!value) continue;
        params.set(key, String(value));
      }
      reply.redirect(`${getLandingPageUrl()}/?${params.toString()}#download`);
    },
  );
};
