// services/otp/core.ts
// Shared OTP/token primitives used by the signup, password-reset, and
// landing-purchase flows. No storage or verification logic lives here.
import crypto from 'crypto';

const OTP_LENGTH = 6;

// 6-digit numeric OTP from 32 bits of randomness (mod 1e6, zero-padded).
export const generateOtp = (): string => {
  const bytes = crypto.randomBytes(4);
  const num = bytes.readUInt32BE(0) % 1_000_000;
  return num.toString().padStart(OTP_LENGTH, '0');
};

export const sha256 = (input: string): string =>
  crypto.createHash('sha256').update(input).digest('hex');

// 32-byte hex random token (signup completion + password-reset tokens).
export const generateToken = (): string => crypto.randomBytes(32).toString('hex');
