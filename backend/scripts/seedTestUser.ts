// scripts/seedTestUser.ts
// Seeds a paid test user into the main app DB so the dev server has a
// signed-in, Crux-Pro-enabled account ready to use without going through
// the Dodo payment flow.
//
//   tsx backend/scripts/seedTestUser.ts
//
// Reads DATABASE_URL from the standard env loader. Idempotent: re-running
// updates the existing rows rather than failing on unique-key collisions.
//
// Maintains the schema invariant noted in prisma/schema.prisma: every
// User.paidAt has at least one matching Payment row, and every 'paid'
// Payment row has a non-null User.paidAt.

import '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { hashPassword } from 'better-auth/crypto';
import { backendSecret } from '../config/env.js';

// Overridable so the same script can seed hosted prod without editing code:
//   DATABASE_URL=<prod> TEST_EMAIL=demo@crux.test tsx backend/scripts/seedTestUser.ts
// Note: User.slug is @unique — if TEST_SLUG is already taken by a real user the
// upsert fails, so pass a distinct TEST_SLUG when seeding a populated database.
const TEST_EMAIL    = (process.env.TEST_EMAIL || 'demo@crux.test').toLowerCase().trim();
const TEST_PASSWORD = process.env.TEST_PASSWORD || 'CruxDemo!2026';
const TEST_NAME     = process.env.TEST_NAME     || 'Crux Demo';
const TEST_SLUG     = process.env.TEST_SLUG     || 'demo';

const main = async (): Promise<void> => {
  if (!backendSecret('DATABASE_URL')) {
    console.error('DATABASE_URL is not set. Export it and re-run.');
    process.exit(1);
  }

  const dbHostFragment = backendSecret('DATABASE_URL')!.replace(/.*@([^/]+)\/.*/, '$1');
  console.log(`→ Target Postgres: ${dbHostFragment}`);
  console.log(`→ Email:    ${TEST_EMAIL}`);
  console.log(`→ Password: ${TEST_PASSWORD}`);
  console.log(`→ Slug:     ${TEST_SLUG}`);
  console.log('');

  const passwordHash = await hashPassword(TEST_PASSWORD);
  const now = new Date();

  try {
    await prisma.$transaction(async (tx) => {
      // ── User ──
      const user = await tx.user.upsert({
        where: { email: TEST_EMAIL },
        create: {
          email: TEST_EMAIL,
          name: TEST_NAME,
          slug: TEST_SLUG,
          emailVerified: true,
          paidAt: now,
        },
        update: {
          name: TEST_NAME,
          slug: TEST_SLUG,
          emailVerified: true,
          paidAt: now,
        },
      });

      // ── Credentials account (better-auth credential provider) ──
      const existingAccount = await tx.account.findFirst({
        where: { userId: user.id, providerId: 'credential' },
      });

      if (existingAccount) {
        await tx.account.update({
          where: { id: existingAccount.id },
          data: { password: passwordHash },
        });
      } else {
        await tx.account.create({
          data: {
            userId: user.id,
            accountId: TEST_EMAIL,
            providerId: 'credential',
            password: passwordHash,
          },
        });
      }

      // ── Payment row (audit invariant: every paidAt has ≥1 Payment) ──
      const dodoOrderId = 'test-seed-order-fixed';
      const existingPayment = await tx.payment.findUnique({
        where: { dodoOrderId },
      });

      if (!existingPayment) {
        await tx.payment.create({
          data: {
            userId: user.id,
            dodoOrderId,
            amount: 0,
            currency: 'USD',
            status: 'paid',
            rawEvent: { source: 'seedTestUser script', at: now.toISOString() },
          },
        });
      }

      console.log(`✓ Seeded user id=${user.id}`);
      console.log(`✓ Credential account ready`);
      console.log(`✓ Payment row present (dodoOrderId=${dodoOrderId})`);
    });

    console.log('\nDone. Sign in with the email + password above.');
    console.log('\nThis account still hits the login OTP gate until you set, on the');
    console.log('backend service (Render → Environment) and redeploy:');
    console.log(`\n  DEMO_NO_OTP_EMAILS=${TEST_EMAIL}\n`);
    console.log('Remove that variable to put the account back behind the OTP.');
  } catch (err) {
    console.error('Seed failed:', err);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
};

main();
