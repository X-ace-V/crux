// Client-side email validation with typo detection.
// HTML5 `type="email"` accepts anything matching user@domain.tld — including
// "gmil.com" and other common misspellings — so we layer a suggestion check
// on top so users catch their own typos before an email is dispatched to
// nowhere.

// ── Known domain typos → canonical correction ──
const COMMON_EMAIL_TYPOS: Record<string, string> = {
  // gmail
  'gmil.com': 'gmail.com',
  'gmai.com': 'gmail.com',
  'gnail.com': 'gmail.com',
  'gmial.com': 'gmail.com',
  'gamil.com': 'gmail.com',
  'gmail.co': 'gmail.com',
  'gmail.cm': 'gmail.com',
  'gmail.con': 'gmail.com',
  'gmail.om': 'gmail.com',
  'gmailcom': 'gmail.com',
  // yahoo
  'yaho.com': 'yahoo.com',
  'yhoo.com': 'yahoo.com',
  'yahooo.com': 'yahoo.com',
  'yaoo.com': 'yahoo.com',
  'yahoo.co': 'yahoo.com',
  'yahoo.cm': 'yahoo.com',
  // hotmail
  'hotmial.com': 'hotmail.com',
  'hotmai.com': 'hotmail.com',
  'hotmal.com': 'hotmail.com',
  'hotnail.com': 'hotmail.com',
  // outlook
  'outlok.com': 'outlook.com',
  'outloo.com': 'outlook.com',
  'outlook.co': 'outlook.com',
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export interface EmailValidation {
  ok: boolean;
  message?: string;
  suggestion?: string;
}

export const validateEmail = (email: string): EmailValidation => {
  const trimmed = email.trim().toLowerCase();

  if (!trimmed) {
    return { ok: false, message: 'Email is required' };
  }

  if (!EMAIL_RE.test(trimmed)) {
    return { ok: false, message: 'Please enter a valid email address' };
  }

  const atIdx = trimmed.lastIndexOf('@');
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);

  const correctedDomain = COMMON_EMAIL_TYPOS[domain];
  if (correctedDomain) {
    return {
      ok: false,
      message: `Did you mean ${local}@${correctedDomain}?`,
      suggestion: `${local}@${correctedDomain}`,
    };
  }

  return { ok: true };
};
