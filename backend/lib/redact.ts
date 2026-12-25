// lib/redact.ts
// Redacts API keys, tokens and secret URL parts from error text before it is shown to a user.
import { getAllProviderKeys } from '../services/storage/apiKeys.js';

// Known key prefixes (OpenAI/Anthropic/OpenRouter/Zen sk-, Google, xAI, Groq, Tavily, GitHub/Copilot tokens), redacted anywhere.
const KEY_PREFIXED = /\b(?:sk-|AIza|xai-|gsk_|tvly-|gh[opsu]_)[\w-]{8,}/g;
// Unprefixed keys (e.g. Deepgram's 40 hex): a 24+ char run mixing letters and digits with a 20+ char
// alphanumeric stretch, so dated ids like claude-haiku-4-5-20251001 stay. Not applied to URL paths.
// Each run is matched once and tested in the callback: lookaheads at every \b were quadratic.
const redactKeyLike = (s: string): string => s.replace(/[\w-]{24,}/g, (run) =>
  /\d/.test(run) && /[A-Za-z]/.test(run) && /[A-Za-z0-9]{20}/.test(run) ? '[redacted]' : run);
// `Bearer <token>` / `Basic <credentials>`; a plain word after it ("Basic plan") is kept.
const AUTH_SCHEME = /\b(Bearer|Basic)(\s+)([^\s,;"']+)/gi;
// A URL ends at whitespace or a common delimiter, so `url=https://a/v1,key=...` leaves the key outside it.
const URL_RE = /(https?:\/\/[^\s,)"'<>]+)/;
// Whole param names (or *_key / *-token / *_secret forms), so author=, design= or keyword= stay.
const SECRET_PARAM = /^(?:(?:[\w.-]*[_-])?(?:key|token|secret)|apikey|auth|authorization|sig|signature|password|passwd|pwd|credentials?)$/i;
// A path segment is only a secret on a high bar (32+ chars mixing digits, upper and lower case),
// so the Zen billing link's wrk_ id and ordinary ids/uuids stay.
const isSecretSegment = (seg: string): boolean =>
  seg.length >= 32 && /^[\w-]+$/.test(seg) && /\d/.test(seg) && /[a-z]/.test(seg) && /[A-Z]/.test(seg);
// Paths are kept except userinfo, Telegram's bot<id>:<token> and secret-looking segments; query/fragment
// values are redacted when the param name is secret-like or the value looks like a key.
const redactUrl = (url: string): string => {
  url = url.replace(/^(https?:\/\/)[^/?#@]*@/, '$1[redacted]@');
  const q = url.search(/[?#]/);
  const urlPath = (q < 0 ? url : url.slice(0, q)).replace(/\/bot(\d+):[\w-]+/g, '/bot$1:[redacted]')
    .split('/').map((seg) => (isSecretSegment(seg) ? '[redacted]' : seg)).join('/');
  if (q < 0) return urlPath;
  // Names and values stop at `?` too, so `?a?a?a…` can't make each match scan to the end.
  return urlPath + url.slice(q).replace(/([?&#;])([^?=&#;]*)=([^?&#;]*)/g, (_m, sep: string, name: string, value: string) =>
    `${sep}${name}=${value && SECRET_PARAM.test(name) ? '[redacted]' : redactKeyLike(value)}`);
};
// A saved value is redacted verbatim when it is 12+ chars and not plain words: it has a digit or symbol,
// mixes cases, or is 20+ long. Placeholders such as `lm-studio` or `my-local-endpoint` stay.
const looksLikeSecret = (v: string): boolean =>
  v.length >= 12 && (v.length >= 20 || /[^A-Za-z_. -]/.test(v) || (/[a-z]/.test(v) && /[A-Z]/.test(v)));
// Error text is cut to this before redacting, so a huge provider message can't stall the turn.
const REDACT_MAX_CHARS = 4096;
// The user's saved key values are redacted verbatim: catches keys with no digits or with .+/ characters.
export const redactKeys = (text: string, username?: string | null): string => {
  // The cut may split a key below the patterns' length, so its partial last token goes too.
  if (text.length > REDACT_MAX_CHARS) text = `${text.slice(0, REDACT_MAX_CHARS).replace(/(?<!\S)\S+$/, '')}…`;
  for (const { apiKey } of username ? getAllProviderKeys(username) : []) {
    if (looksLikeSecret(apiKey)) text = text.split(apiKey).join('[redacted]');
  }
  return text.replace(KEY_PREFIXED, '[redacted]')
    .replace(AUTH_SCHEME, (m, scheme: string, space: string, cred: string) => (/^[A-Za-z][a-z]*$/.test(cred) ? m : `${scheme}${space}[redacted]`))
    .split(URL_RE)
    .map((part, i) => (i % 2 ? redactUrl(part) : redactKeyLike(part)))
    .join('');
};
