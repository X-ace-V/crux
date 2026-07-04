import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import crypto from 'node:crypto';
import { prisma } from '../lib/prisma.js';
import { rl } from '../middleware/rateLimit.js';
import { sendPurchaseOtpEmail } from '../services/email/mailer.js';
import { createDodoCheckoutSession, isDodoEnabled } from '../payments/dodoClient.js';
import {
  applyLandingPaymentSucceeded,
  normalizePurchaseEmail,
} from '../payments/prepaidPurchase.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('LANDING-PURCHASE');

const LANDING_PURCHASE_PREFIX = 'landing-purchase:';
const OTP_EXPIRY_MINUTES = 5;
const OTP_LENGTH = 6;
const MAX_OTP_ATTEMPTS = 5;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const sha256 = (input: string): string =>
  crypto.createHash('sha256').update(input).digest('hex');

const generateOtp = (): string => {
  const bytes = crypto.randomBytes(4);
  const num = bytes.readUInt32BE(0) % 1_000_000;
  return num.toString().padStart(OTP_LENGTH, '0');
};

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
  await prisma.verification.deleteMany({
    where: { identifier: verificationIdentifier(email) },
  });

  const otp = generateOtp();
  await prisma.verification.create({
    data: {
      identifier: verificationIdentifier(email),
      // `attempts` counts wrong guesses so the code self-invalidates after
      // MAX_OTP_ATTEMPTS rather than relying on the IP rate limit alone.
      value: JSON.stringify({ hash: sha256(otp), attempts: 0 }),
      expiresAt: new Date(Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000),
    },
  });

  await sendPurchaseOtpEmail(email, otp);
};

const consumePurchaseCode = async (email: string, otp: string): Promise<boolean> => {
  const record = await prisma.verification.findFirst({
    where: {
      identifier: verificationIdentifier(email),
      expiresAt: { gt: new Date() },
    },
  });

  if (!record) return false;

  let stored: { hash: string; attempts?: number };
  try {
    stored = JSON.parse(record.value);
  } catch {
    return false;
  }

  if (stored.hash !== sha256(otp)) {
    // Wrong guess — count it and invalidate the code after too many, so the
    // IP rate limit isn't the only defense against code brute-forcing.
    const attempts = (stored.attempts ?? 0) + 1;
    if (attempts >= MAX_OTP_ATTEMPTS) {
      await prisma.verification.deleteMany({ where: { id: record.id } });
    } else {
      await prisma.verification.update({
        where: { id: record.id },
        data: { value: JSON.stringify({ ...stored, attempts }) },
      });
    }
    return false;
  }

  const deleted = await prisma.verification.deleteMany({ where: { id: record.id } });
  return deleted.count > 0;
};

const rejectIfAlreadyPaid = async (
  email: string,
  reply: FastifyReply,
): Promise<boolean> => {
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

  if (user?.paidAt || prepaid?.status === 'paid' || prepaid?.status === 'claimed') {
    reply.status(409).send({ code: 'ALREADY_PAID', message: 'This email already has a Crux purchase.' });
    return true;
  }

  return false;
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
      if (await rejectIfAlreadyPaid(email, reply)) return;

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
      if (await rejectIfAlreadyPaid(email, reply)) return;

      const verified = await consumePurchaseCode(email, rawOtp.trim());
      if (!verified) {
        return reply.status(400).send({ message: 'Invalid or expired verification code' });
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
        reply.send({ devPaid: true, paid: true, paymentId });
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
            dodoPaymentId: session.paymentId,
            status: 'checkout_created',
          },
          update: {
            dodoPaymentId: session.paymentId,
            status: 'checkout_created',
          },
        });

        log.info(`Created landing checkout for ${email} (paymentId=${session.paymentId})`);
        reply.send({ checkoutUrl: session.checkoutUrl, paymentId: session.paymentId });
      } catch (err) {
        log.error('Landing checkout creation failed:', (err as Error)?.message || err);
        reply.status(502).send({ error: 'Could not create checkout session' });
      }
    },
  );

  fastify.get<{ Querystring: { paymentId?: string; payment_id?: string } }>(
    '/api/landing/purchase/status',
    { config: { rateLimit: rl('polling') } },
    async (request, reply) => {
      const paymentId = request.query.paymentId || request.query.payment_id;
      if (!paymentId || typeof paymentId !== 'string') {
        return reply.status(400).send({ message: 'paymentId is required' });
      }

      const [payment, prepaid] = await Promise.all([
        prisma.payment.findUnique({
          where: { dodoOrderId: paymentId },
          select: { status: true },
        }),
        prisma.prepaidPurchase.findUnique({
          where: { dodoPaymentId: paymentId },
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
