// services/email/mailer.ts
import nodemailer from 'nodemailer';
import { createLogger } from '../../utils/logger.js';
import { maskEmail } from '../../utils/redact.js';

const log = createLogger('MAILER');

const SMTP_HOST = process.env.SMTP_HOST || 'smtpout.secureserver.net';
const SMTP_PORT = Number(process.env.SMTP_PORT) || 465;
const SMTP_USER = process.env.SMTP_USER || 'team@crux.org.in';
const SMTP_PASS = process.env.SMTP_PASS || '';
const EMAIL_FROM = process.env.EMAIL_FROM || 'Crux <team@crux.org.in>';

// Dev-mode short-circuit: bypass SMTP entirely and log the link/OTP. GoDaddy's
// 465 endpoint is frequently blocked from local networks (residential ISPs,
// corp VPN) — without this fallback every dev signup hits a 90-second
// connection-timeout, surfaces a 500 to the renderer, and the email never
// arrives. Mirrors the Dev-Mode Analytics Gate pattern: nothing leaves the
// process in development. Set MAILER_FORCE_SMTP=1 to override (e.g. when
// genuinely testing the SMTP transport in dev).
const DEV_MODE_LOG_ONLY =
  process.env.NODE_ENV === 'development' && process.env.MAILER_FORCE_SMTP !== '1';

// Explicit timeouts so SMTP failures surface in seconds, not minutes. Without
// these nodemailer inherits the OS default (~75s on macOS) and every signup
// stalls until the request times out further upstream. 8s is generous for a
// healthy connection and short enough to keep the renderer responsive.
const SMTP_TIMEOUT_MS = 8000;

const transporter = DEV_MODE_LOG_ONLY ? null : nodemailer.createTransport({
  host: SMTP_HOST,
  port: SMTP_PORT,
  secure: SMTP_PORT === 465,
  auth: {
    user: SMTP_USER,
    pass: SMTP_PASS,
  },
  connectionTimeout: SMTP_TIMEOUT_MS,
  greetingTimeout: SMTP_TIMEOUT_MS,
  socketTimeout: SMTP_TIMEOUT_MS,
});

if (DEV_MODE_LOG_ONLY) {
  log.info('Dev mode active - verification emails logged to console, SMTP transport disabled. Set MAILER_FORCE_SMTP=1 to override.');
} else if (transporter) {
  transporter.verify().then(() => {
    log.info('SMTP connection verified successfully');
  }).catch((err) => {
    log.error('SMTP verification failed:', err.message);
  });
}

export const sendVerificationLinkEmail = async (to: string, link: string): Promise<void> => {
  if (DEV_MODE_LOG_ONLY || !transporter) {
    log.info(`[DEV] Verification link for ${maskEmail(to)}: ${link}`);
    return;
  }

  const html = `
    <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px; background: #FAF9F5; border-radius: 16px;">
      <div style="text-align: center; margin-bottom: 24px;">
        <h2 style="color: #141414; margin: 0; font-size: 22px;">Verify Your Email</h2>
      </div>
      <p style="color: #333; font-size: 15px; line-height: 1.6;">
        Welcome to Crux! Click the button below to verify your email address and activate your account.
      </p>
      <div style="text-align: center; margin: 28px 0;">
        <a href="${link}" style="display: inline-block; font-size: 15px; font-weight: 600; color: #fff; background: #141414; padding: 14px 36px; border-radius: 12px; text-decoration: none;">
          Verify Email
        </a>
      </div>
      <p style="color: #666; font-size: 13px; line-height: 1.5;">
        This link expires in <strong>5 minutes</strong>. If you didn't create an account, you can safely ignore this email.
      </p>
      <p style="color: #999; font-size: 12px; line-height: 1.5; margin-top: 16px; word-break: break-all;">
        If the button doesn't work, copy and paste this link into your browser:<br/>
        <a href="${link}" style="color: #666;">${link}</a>
      </p>
      <hr style="border: none; border-top: 1px solid #e0dcd6; margin: 24px 0;" />
      <p style="color: #999; font-size: 12px; text-align: center;">Crux &mdash; crux.org.in</p>
    </div>
  `;

  try {
    await transporter.sendMail({
      from: EMAIL_FROM,
      to,
      subject: 'Crux - Verify Your Email',
      html,
    });
    log.info(`Verification email sent to ${maskEmail(to)}`);
  } catch (err: any) {
    log.error('Failed to send verification email:', err.message);
    throw new Error('Failed to send verification email');
  }
};

export const sendOtpEmail = async (to: string, otp: string): Promise<void> => {
  if (DEV_MODE_LOG_ONLY || !transporter) {
    log.info(`[DEV] Password-reset OTP issued for ${maskEmail(to)}: ${otp}`);
    return;
  }

  const html = `
    <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px; background: #FAF9F5; border-radius: 16px;">
      <div style="text-align: center; margin-bottom: 24px;">
        <h2 style="color: #141414; margin: 0; font-size: 22px;">Password Reset</h2>
      </div>
      <p style="color: #333; font-size: 15px; line-height: 1.6;">
        You requested a password reset for your Crux account. Use the code below to verify your identity:
      </p>
      <div style="text-align: center; margin: 28px 0;">
        <span style="display: inline-block; font-size: 32px; font-weight: 700; letter-spacing: 8px; color: #141414; background: #fff; padding: 16px 32px; border-radius: 12px; border: 1px solid #e0dcd6;">
          ${otp}
        </span>
      </div>
      <p style="color: #666; font-size: 13px; line-height: 1.5;">
        This code expires in <strong>10 minutes</strong>. If you didn't request this, you can safely ignore this email.
      </p>
      <hr style="border: none; border-top: 1px solid #e0dcd6; margin: 24px 0;" />
      <p style="color: #999; font-size: 12px; text-align: center;">Crux &mdash; crux.org.in</p>
    </div>
  `;

  try {
    await transporter.sendMail({
      from: EMAIL_FROM,
      to,
      subject: 'Crux - Password Reset Code',
      html,
    });
    log.info(`OTP email sent to ${maskEmail(to)}`);
  } catch (err: any) {
    log.error('Failed to send OTP email:', err.message);
    throw new Error('Failed to send verification email');
  }
};

export const sendSignupOtpEmail = async (to: string, otp: string): Promise<void> => {
  if (DEV_MODE_LOG_ONLY || !transporter) {
    log.info(`[DEV] Signup OTP issued for ${maskEmail(to)}: ${otp}`);
    return;
  }

  const html = `
    <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px; background: #FAF9F5; border-radius: 16px;">
      <div style="text-align: center; margin-bottom: 24px;">
        <h2 style="color: #141414; margin: 0; font-size: 22px;">Verify Your Email</h2>
      </div>
      <p style="color: #333; font-size: 15px; line-height: 1.6;">
        Welcome to Crux! Use the code below to verify your email address and continue creating your account.
      </p>
      <div style="text-align: center; margin: 28px 0;">
        <span style="display: inline-block; font-size: 32px; font-weight: 700; letter-spacing: 8px; color: #141414; background: #fff; padding: 16px 32px; border-radius: 12px; border: 1px solid #e0dcd6;">
          ${otp}
        </span>
      </div>
      <p style="color: #666; font-size: 13px; line-height: 1.5;">
        This code expires in <strong>5 minutes</strong>. If you didn't create an account, you can safely ignore this email.
      </p>
      <hr style="border: none; border-top: 1px solid #e0dcd6; margin: 24px 0;" />
      <p style="color: #999; font-size: 12px; text-align: center;">Crux &mdash; crux.org.in</p>
    </div>
  `;

  try {
    await transporter.sendMail({
      from: EMAIL_FROM,
      to,
      subject: 'Crux - Verification Code',
      html,
    });
    log.info(`Signup OTP email sent to ${maskEmail(to)}`);
  } catch (err: any) {
    log.error('Failed to send signup OTP email:', err.message);
    throw new Error('Failed to send verification email');
  }
};

export const sendLoginOtpEmail = async (to: string, otp: string): Promise<void> => {
  if (DEV_MODE_LOG_ONLY || !transporter) {
    log.info(`[DEV] Sign-in OTP issued for ${maskEmail(to)}: ${otp}`);
    return;
  }

  const html = `
    <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px; background: #FAF9F5; border-radius: 16px;">
      <div style="text-align: center; margin-bottom: 24px;">
        <h2 style="color: #141414; margin: 0; font-size: 22px;">Sign In to Crux</h2>
      </div>
      <p style="color: #333; font-size: 15px; line-height: 1.6;">
        Use the code below to finish signing in to your Crux account:
      </p>
      <div style="text-align: center; margin: 28px 0;">
        <span style="display: inline-block; font-size: 32px; font-weight: 700; letter-spacing: 8px; color: #141414; background: #fff; padding: 16px 32px; border-radius: 12px; border: 1px solid #e0dcd6;">
          ${otp}
        </span>
      </div>
      <p style="color: #666; font-size: 13px; line-height: 1.5;">
        This code expires in <strong>5 minutes</strong>. If you didn't try to sign in, you can safely ignore this email.
      </p>
      <hr style="border: none; border-top: 1px solid #e0dcd6; margin: 24px 0;" />
      <p style="color: #999; font-size: 12px; text-align: center;">Crux &mdash; crux.org.in</p>
    </div>
  `;

  try {
    await transporter.sendMail({
      from: EMAIL_FROM,
      to,
      subject: 'Crux - Your Sign-In Code',
      html,
    });
    log.info(`Sign-in OTP email sent to ${maskEmail(to)}`);
  } catch (err: any) {
    log.error('Failed to send sign-in OTP email:', err.message);
    throw new Error('Failed to send verification email');
  }
};

// One-time "thank you for your purchase" confirmation. Sent exactly once per
// payment (tracked by services/email/purchaseConfirmation.ts). The invoice link
// is included only when we actually have one for THIS buyer's payment, so no
// customer can ever receive another customer's invoice. Note: no em-dashes
// anywhere in this email by request, including the footer separator.
export const sendPurchaseConfirmationEmail = async (
  to: string,
  opts: { invoiceUrl?: string | null } = {},
): Promise<void> => {
  const invoiceUrl = opts.invoiceUrl?.trim() || '';

  if (DEV_MODE_LOG_ONLY || !transporter) {
    log.info(
      `[DEV] Purchase confirmation for ${maskEmail(to)}${invoiceUrl ? ` (invoice: ${invoiceUrl})` : ' (no invoice link)'}`,
    );
    return;
  }

  const invoiceBlock = invoiceUrl
    ? `
      <div style="text-align: center; margin: 28px 0;">
        <a href="${invoiceUrl}" style="display: inline-block; font-size: 15px; font-weight: 600; color: #fff; background: #141414; padding: 14px 36px; border-radius: 12px; text-decoration: none;">
          View Your Invoice
        </a>
      </div>
      <p style="color: #999; font-size: 12px; line-height: 1.5; word-break: break-all;">
        If the button does not work, copy and paste this link into your browser:<br/>
        <a href="${invoiceUrl}" style="color: #666;">${invoiceUrl}</a>
      </p>`
    : '';

  const html = `
    <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px; background: #FAF9F5; border-radius: 16px;">
      <div style="text-align: center; margin-bottom: 24px;">
        <h2 style="color: #141414; margin: 0; font-size: 22px;">Thank You for Choosing Crux</h2>
      </div>
      <p style="color: #333; font-size: 15px; line-height: 1.6;">
        Your purchase is confirmed. Thank you for putting your trust in Crux. We are truly grateful to have you on board, and we cannot wait to see what you build.
      </p>
      <p style="color: #333; font-size: 15px; line-height: 1.6;">
        Your Crux Pro access is now active. This is a one time purchase, so it is yours for good.
      </p>
      ${invoiceBlock}
      <hr style="border: none; border-top: 1px solid #e0dcd6; margin: 24px 0;" />
      <p style="color: #999; font-size: 12px; text-align: center;">Crux, crux.org.in</p>
    </div>
  `;

  try {
    await transporter.sendMail({
      from: EMAIL_FROM,
      to,
      subject: 'Thank you for choosing Crux',
      html,
    });
    log.info(`Purchase confirmation email sent to ${maskEmail(to)}`);
  } catch (err: any) {
    log.error('Failed to send purchase confirmation email:', err.message);
    throw new Error('Failed to send purchase confirmation email');
  }
};

export const sendPurchaseOtpEmail = async (to: string, otp: string): Promise<void> => {
  if (DEV_MODE_LOG_ONLY || !transporter) {
    log.info(`[DEV] Landing purchase OTP issued for ${maskEmail(to)}: ${otp}`);
    return;
  }

  const html = `
    <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px; background: #FAF9F5; border-radius: 16px;">
      <div style="text-align: center; margin-bottom: 24px;">
        <h2 style="color: #141414; margin: 0; font-size: 22px;">Verify Your Email</h2>
      </div>
      <p style="color: #333; font-size: 15px; line-height: 1.6;">
        Use the code below to verify your email and continue purchasing Crux.
      </p>
      <div style="text-align: center; margin: 28px 0;">
        <span style="display: inline-block; font-size: 32px; font-weight: 700; letter-spacing: 8px; color: #141414; background: #fff; padding: 16px 32px; border-radius: 12px; border: 1px solid #e0dcd6;">
          ${otp}
        </span>
      </div>
      <p style="color: #666; font-size: 13px; line-height: 1.5;">
        This code expires in <strong>5 minutes</strong>. If you didn't request this, you can safely ignore this email.
      </p>
      <hr style="border: none; border-top: 1px solid #e0dcd6; margin: 24px 0;" />
      <p style="color: #999; font-size: 12px; text-align: center;">Crux &mdash; crux.org.in</p>
    </div>
  `;

  try {
    await transporter.sendMail({
      from: EMAIL_FROM,
      to,
      subject: 'Crux - Purchase Verification Code',
      html,
    });
    log.info(`Purchase OTP email sent to ${maskEmail(to)}`);
  } catch (err: any) {
    log.error('Failed to send purchase OTP email:', err.message);
    throw new Error('Failed to send verification email');
  }
};
