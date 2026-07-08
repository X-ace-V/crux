// services/otp/verification.ts
// Store/verify/attempt-track/consume cycle over the better-auth `verification`
// table, shared by the password-reset and landing-purchase OTP flows. The
// signup flow keeps its own store/consume (different payload: `otpHash` + name).
// Callers own the identifier prefix and the email template.
import { prisma } from '../../lib/prisma.js';
import { generateOtp, sha256 } from './core.js';

interface OtpPayload {
  hash: string;
  attempts?: number;
}

// Replace any existing code for this identifier and store a fresh hashed OTP.
// Returns the plaintext code so the caller can email it.
export const storeOtp = async (
  identifier: string,
  expiryMinutes: number,
): Promise<string> => {
  await prisma.verification.deleteMany({ where: { identifier } });

  const otp = generateOtp();
  await prisma.verification.create({
    data: {
      identifier,
      value: JSON.stringify({ hash: sha256(otp), attempts: 0 }),
      expiresAt: new Date(Date.now() + expiryMinutes * 60 * 1000),
    },
  });

  return otp;
};

// Verify a submitted code and consume it single-use on success. Wrong guesses
// bump a per-code counter and drop the record at maxAttempts. Legacy bare-hash
// values (pre `{hash, attempts}` format) are tolerated. `raceSafe` picks the
// delete primitive: true → deleteMany (never throws), false → delete (throws on
// a concurrent delete) — each preserves its call site's original semantics.
export const verifyOtp = async (
  identifier: string,
  otp: string,
  maxAttempts: number,
  raceSafe: boolean,
): Promise<boolean> => {
  const record = await prisma.verification.findFirst({
    where: {
      identifier,
      expiresAt: { gt: new Date() },
    },
  });

  if (!record) return false;

  let stored: OtpPayload | null = null;
  try {
    const parsed = JSON.parse(record.value);
    if (parsed && typeof parsed === 'object' && typeof parsed.hash === 'string') {
      stored = parsed;
    }
  } catch {
    // Legacy bare-hash value — handled via the record.value comparison below.
  }

  const hashMatches = stored ? stored.hash === sha256(otp) : record.value === sha256(otp);

  if (!hashMatches) {
    // Legacy bare-hash records carry no counter (they expire within minutes),
    // so the cap only applies to the new format.
    if (stored) {
      const attempts = (stored.attempts ?? 0) + 1;
      if (attempts >= maxAttempts) {
        if (raceSafe) {
          await prisma.verification.deleteMany({ where: { id: record.id } });
        } else {
          await prisma.verification.delete({ where: { id: record.id } });
        }
      } else {
        await prisma.verification.update({
          where: { id: record.id },
          data: { value: JSON.stringify({ ...stored, attempts }) },
        });
      }
    }
    return false;
  }

  if (raceSafe) {
    const deleted = await prisma.verification.deleteMany({ where: { id: record.id } });
    return deleted.count > 0;
  }
  await prisma.verification.delete({ where: { id: record.id } });
  return true;
};
