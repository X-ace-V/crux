// electron/update-log.js
// Append-only JSONL journal of the auto-update lifecycle, for support and
// debugging. One line per event:
//   {"ts":"2026-07-08T10:12:03.481Z","appVersion":"0.0.70","event":"update-downloaded","version":"0.0.71","seconds":41}
//
// On-disk location: <cruxRoot>/.system/update-log.jsonl. We resolve it via
// app.getPath('userData') + FILE_NAME and never hardcode the directory — main.js
// remaps userData to the hidden `<cruxRoot>/.system` folder (see the
// app.setPath('userData', systemDir) block near the top of main.js), so
// userData IS `.system` and is the single source of truth for the path.
//
// Events written: check-started, update-available, update-not-available,
// update-downloaded, install-requested (pill click), updated (first launch
// after an install, with from → to), and error (with a consecutive-failure
// count so a dead feed is visible at a glance).
//
// Secrecy: every string value written is passed through sanitize() inside
// appendUpdateLog (below) so ALL callers, present and future, are covered
// without needing to scrub at the call site. electron-updater error strings can
// embed signed asset URLs (auth in the query string), GitHub tokens, and
// absolute paths carrying the OS username — none of which belong in a support
// log. The file is also created 0o600 (owner-only) so a fresh journal isn't
// group/world-readable on macOS/Linux (mode is a no-op on Windows).

import fs from 'fs';
import os from 'os';
import path from 'path';
import { app } from 'electron';

const FILE_NAME = 'update-log.jsonl';
const MAX_BYTES = 256 * 1024; // trim threshold
const KEEP_LINES = 300; // lines kept after a trim
const MAX_FIELD_CHARS = 400; // per-value cap on journaled strings
const FILE_MODE = 0o600; // owner read/write only (applied on file creation)

// Fields that are structurally fixed or semver-ish and carry no secrets — never
// run them through sanitize (e.g. sanitize would mangle a legitimate value or
// waste work). Everything else that is a string gets scrubbed.
const PROTECTED_KEYS = new Set(['event', 'ts', 'appVersion', 'version', 'from', 'to']);

// Precompiled once: the user's home dir, escaped for use as a literal in a
// RegExp. Guarded because os.homedir() can (rarely) return empty.
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const HOME_DIR = os.homedir();
const HOME_DIR_RE = HOME_DIR ? new RegExp(escapeRegExp(HOME_DIR), 'g') : null;

// Redact anything credential- or identity-bearing before it hits disk. Pure
// regex/string ops, dependency-free. Non-string input passes through untouched
// so a malformed caller never throws here.
const sanitize = (message) => {
  if (typeof message !== 'string') {
    if (message == null) return message; // null/undefined — nothing to scrub
    message = String(message); // coerce anything else defensively
  }
  let out = message;
  // 1. URL query strings carry the signed auth token on release/asset URLs
  //    (?token=…, ?X-Amz-Signature=…). Drop from "?" to the end of the URL
  //    token (first whitespace, quote, or angle bracket).
  out = out.replace(/\?[^\s"'<>]*/g, '');
  // 2. GitHub tokens in any form — personal-access (ghp_ / github_pat_), OAuth
  //    (gho_), user/server/refresh (ghu_ / ghs_ / ghr_). Never store the raw
  //    credential.
  out = out.replace(/\bgh[pousr]_[A-Za-z0-9_]+/g, '[redacted]');
  out = out.replace(/\bgithub_pat_[A-Za-z0-9_]+/g, '[redacted]');
  // 3. "Bearer <token>" / "token <token>" Authorization fragments that leak
  //    into error dumps. Keep the scheme word, redact the credential.
  out = out.replace(/\b(Bearer|token)\s+[A-Za-z0-9._~+/-]+=*/gi, '$1 [redacted]');
  // 4. The user's home dir embeds their OS username; collapse it to "~" so the
  //    username never lands in the log.
  if (HOME_DIR_RE) out = out.replace(HOME_DIR_RE, '~');
  // 5. Bound the stored value so a giant stack trace / HTML error body can't
  //    bloat the journal.
  return out.slice(0, MAX_FIELD_CHARS);
};

const filePath = () => path.join(app.getPath('userData'), FILE_NAME);

// Keep the journal bounded: if it grows past MAX_BYTES, keep only the tail.
const trimIfNeeded = () => {
  try {
    const stat = fs.statSync(filePath());
    if (stat.size <= MAX_BYTES) return;
    const lines = fs.readFileSync(filePath(), 'utf-8').split('\n').filter(Boolean);
    fs.writeFileSync(filePath(), lines.slice(-KEEP_LINES).join('\n') + '\n', {
      encoding: 'utf-8',
      mode: FILE_MODE,
    });
  } catch {
    /* missing file or read failure — nothing to trim */
  }
};

export const appendUpdateLog = (event, data = {}) => {
  try {
    trimIfNeeded();
    // Scrub every string value in `data` except the protected keys, so no
    // caller can leak a URL/token/username no matter what it passes.
    const safeData = {};
    for (const [key, value] of Object.entries(data)) {
      safeData[key] =
        typeof value === 'string' && !PROTECTED_KEYS.has(key) ? sanitize(value) : value;
    }
    const entry = {
      ts: new Date().toISOString(),
      appVersion: app.getVersion(),
      event,
      ...safeData,
    };
    fs.appendFileSync(filePath(), JSON.stringify(entry) + '\n', {
      encoding: 'utf-8',
      mode: FILE_MODE,
    });
  } catch (err) {
    console.warn('[update-log] append failed:', err?.message || err);
  }
};
