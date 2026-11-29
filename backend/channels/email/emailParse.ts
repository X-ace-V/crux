// channels/email/emailParse.ts
// Pure helpers for the email channel: address/Message-ID/subject normalization,
// quoted-reply + signature stripping, loop/auto-responder detection, and a
// light SPF/DKIM gate. No I/O — easy to reason about and test.

import type { ParsedMail } from 'mailparser';

// ── Normalization ──

export const normalizeAddress = (addr?: string | null): string =>
  (addr ?? '').trim().toLowerCase();

// Message-IDs are compared/stored bare (no angle brackets, lowercased). RFC
// 5322 makes the local part case-sensitive in theory, but real-world clients
// are inconsistent and we only ever compare IDs we both stored and received,
// so lowercasing is safe and avoids spurious thread misses.
export const normalizeMessageId = (id?: string | null): string => {
  if (!id) return '';
  const m = id.match(/<([^>]+)>/);
  return (m ? m[1] : id).trim().toLowerCase();
};

// Pull every Message-ID out of an In-Reply-To / References header value, which
// may hold several space- or newline-separated `<id>` tokens.
export const extractMessageIds = (value?: string | string[] | null): string[] => {
  if (!value) return [];
  const raw = Array.isArray(value) ? value.join(' ') : value;
  const ids = raw.match(/<[^>]+>/g);
  const list = ids ?? raw.split(/\s+/);
  return list.map(normalizeMessageId).filter(Boolean);
};

const RE_FWD_PREFIX = /^\s*(re|fw|fwd|aw|wg|sv|vs|antw|rép|res)\s*(\[\d+\])?\s*:\s*/i;

// Strip leading Re:/Fwd: (and common localized variants), collapse whitespace.
// Applied repeatedly so "Re: Fwd: Re: x" → "x".
export const normalizeSubject = (subject?: string | null): string => {
  let s = (subject ?? '').replace(/\s+/g, ' ').trim();
  let prev: string;
  do {
    prev = s;
    s = s.replace(RE_FWD_PREFIX, '').trim();
  } while (s !== prev);
  return s;
};

// ── Body cleanup ──

// Markers that begin quoted history. Everything from the first match onward is
// dropped so the agent only sees the new text, not the entire thread re-pasted
// on every reply.
const QUOTE_MARKERS: RegExp[] = [
  /^\s*On .+ wrote:\s*$/im,                       // Gmail / Apple Mail
  /^\s*-{2,}\s*Original Message\s*-{2,}\s*$/im,   // Outlook
  /^\s*_{5,}\s*$/m,                                // Outlook divider line
  /^\s*From:\s.+\b(Sent|Date):\s/im,              // Outlook header block
  /^\s*El .+ escribió:\s*$/im,                     // Spanish
  /^\s*Le .+ a écrit\s*:\s*$/im,                    // French
  /^\s*Am .+ schrieb .+:\s*$/im,                    // German
];

// Best-effort: strip quoted history + a trailing signature. Heuristic, not a
// full RFC parser — the goal is to keep the agent's prompt clean, and a stray
// quoted line is harmless. Errs toward keeping content over dropping it.
export const stripQuotedReply = (input: string): string => {
  let text = (input ?? '').replace(/\r\n/g, '\n');

  let cutAt = text.length;
  for (const re of QUOTE_MARKERS) {
    const m = re.exec(text);
    if (m && m.index < cutAt) cutAt = m.index;
  }
  text = text.slice(0, cutAt);

  // Drop a run of '>' quote lines at the very end (leftover inline quoting).
  const lines = text.split('\n');
  while (lines.length && /^\s*>/.test(lines[lines.length - 1])) lines.pop();

  // Drop a standard "-- " signature block.
  const sigIdx = lines.findIndex((l) => /^--\s?$/.test(l));
  const trimmed = sigIdx >= 0 ? lines.slice(0, sigIdx) : lines;

  return trimmed.join('\n').trim();
};

// Crude HTML→text fallback for HTML-only emails where mailparser gave us no
// text/plain part. Good enough to feed the agent a readable prompt.
export const htmlToText = (html?: string | false | null): string => {
  if (!html) return '';
  return html
    .replace(/<\s*br\s*\/?\s*>/gi, '\n')
    .replace(/<\/\s*(p|div|tr|li|h[1-6])\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
};

// ── Safety gates ──

const header = (parsed: ParsedMail, name: string): string => {
  const v = parsed.headers.get(name);
  return typeof v === 'string' ? v : v != null ? String(v) : '';
};

// Detect auto-responders, mailing lists, bounces, and our own no-reply mail so
// the agent never gets into a reply loop with a vacation responder.
export const isAutomated = (parsed: ParsedMail): boolean => {
  const autoSubmitted = header(parsed, 'auto-submitted').toLowerCase();
  if (autoSubmitted && autoSubmitted !== 'no') return true;

  const precedence = header(parsed, 'precedence').toLowerCase();
  if (/bulk|list|junk|auto_reply/.test(precedence)) return true;

  if (header(parsed, 'list-id') || header(parsed, 'list-unsubscribe')) return true;
  if (header(parsed, 'x-autoreply') || header(parsed, 'x-autorespond')) return true;
  if (header(parsed, 'x-auto-response-suppress')) return true;

  const from = normalizeAddress(parsed.from?.value?.[0]?.address);
  if (/^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounce)/.test(from)) return true;

  return false;
};

// Spoofing gate for an allowlisted From, part 1 (part 2, the Sent-mailbox check,
// lives in emailService). The receiving provider prepends its own
// Authentication-Results header, so only the TOPMOST one is trusted (lower ones may
// be forged by the sender). Verdict:
//   'fail': dmarc=fail. Always dropped.
//   'pass': dmarc=pass for the From domain, or dkim=pass with header.d/header.i
//           aligned to it, or spf=pass with smtp.mailfrom aligned to it.
//   'none': no header, or no aligned pass. Only accepted if the account's own Sent
//           mailbox holds the same message (Gmail doesn't stamp mail to yourself).
// Aligned = same domain or one is a subdomain of the other (relaxed alignment
// without the public-suffix lookup).
export type AuthVerdict = 'pass' | 'fail' | 'none';

/** First Authentication-Results field of a raw header block, unfolded. */
export const topAuthResults = (rawHeaders: string): string | undefined => {
  const m = /(?:^|\r?\n)authentication-results:([^\r\n]*(?:\r?\n[ \t][^\r\n]*)*)/i.exec(rawHeaders);
  return m ? m[1].replace(/\r?\n[ \t]+/g, ' ') : undefined;
};

export const authVerdict = (arValue: string | undefined, fromDomain: string): AuthVerdict => {
  const from = fromDomain.toLowerCase();
  if (!arValue || !from) return 'none';
  const results = arValue.toLowerCase().split(';').map((r) => r.trim());
  if (results.some((r) => /^dmarc=fail\b/.test(r))) return 'fail';
  const aligned = (d?: string) => !!d && (d === from || from.endsWith(`.${d}`) || d.endsWith(`.${from}`));
  const pass = results.some((r) => {
    if (/^dmarc=pass\b/.test(r)) return aligned(/header\.from=([^\s;]+)/.exec(r)?.[1]);
    if (/^dkim=pass\b/.test(r)) return aligned(/header\.[di]=(?:[^@\s;]*@)?([^\s;]+)/.exec(r)?.[1]);
    if (/^spf=pass\b/.test(r)) return aligned(/smtp\.mailfrom=(?:[^@\s;]*@)?([^\s;]+)/.exec(r)?.[1]);
    return false;
  });
  return pass ? 'pass' : 'none';
};
