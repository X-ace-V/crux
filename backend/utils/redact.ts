// utils/redact.ts
// Keep PII out of logs. Hosted is a multi-tenant server — a user's real email
// or phone must never be written to shared logs. Use these to mask to a hint,
// or prefer an internal id (cruxUserId/sessionId) for correlation instead.

// "alice@gmail.com" → "a***@gmail.com"
export const maskEmail = (addr?: string | null): string => {
  const a = (addr ?? '').trim();
  const at = a.indexOf('@');
  if (at <= 0) return a ? '***' : '<none>';
  return `${a[0]}***${a.slice(at)}`;
};

// "919876543210@s.whatsapp.net" / "+91 98765 43210" → "***3210"
export const maskPhone = (value?: string | null): string => {
  const digits = (value ?? '').replace(/\D/g, '');
  if (!digits) return '<none>';
  return `***${digits.slice(-4)}`;
};
