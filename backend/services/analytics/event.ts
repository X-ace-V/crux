// services/analytics/event.ts
// The single write API for analytics events. Use from anywhere in the backend:
//
//   import { event } from '../services/analytics/event.js';
//   event.record('chat.sent', { user_id, session_id, model, agent });
//
// Fire-and-forget — never blocks the caller. PII is auto-redacted.
//
// The actual sink is runtime-specific:
//   - hosted: buffered write to Neon (registered by writer.ts)
//   - local:  HTTP forward to hosted + offline queue (registered by forwarder.ts)
// Before any sink registers, calls are silently dropped — same as today's
// "graceful degradation when ANALYTICS_DATABASE_URL is unset" behavior.

import { dispatchEvent } from './collector.js';

export interface PendingEvent {
  type: string;
  level: 'info' | 'warn' | 'error';
  user_id: string | null;
  session_id: string | null;
  request_id: string | null;
  payload: Record<string, unknown>;
  ts: Date;
}

// ── Event types catalog ────────────────────────────────────────────────────
// Add new types here so they're discoverable. Format: 'noun.verb_past'
export type EventType =
  // Lifecycle
  | 'server.started'
  | 'server.stopped'
  // Auth
  | 'user.signed_up'
  | 'user.signed_in'
  | 'user.signed_out'
  | 'user.sign_in_failed'
  // Rejected device tokens, aggregated by rejectedTokenLog (per-request 401s
  // on reconnect endpoints are excluded from http sampling - this is the signal)
  | 'auth.device_rejected'
  | 'auth.token_rejected'
  // Sessions
  | 'session.created'
  | 'session.idle'
  // Messages
  | 'chat.sent'
  | 'chat.completed'
  // MCP
  | 'mcp.connected'
  | 'mcp.disconnected'
  | 'mcp.connect_failed'
  // Tools
  | 'tool.called'
  | 'tool.failed'
  // Performance / health
  | 'background.completed'
  | 'background.failed'
  | 'model.api_called'
  | 'model.api_failed';

export type EventLevel = 'info' | 'warn' | 'error';

export interface EventOptions {
  level?: EventLevel;
  user_id?: string | null;
  session_id?: string | null;
  request_id?: string | null;
}

// ── PII redaction (defense in depth) ──────────────────────────────────────
// Same key list as the logger's redact(). Strips sensitive fields from payloads
// before they hit the analytics DB. Never log raw user content (messages, prompts).
const SENSITIVE_KEYS = new Set([
  'password', 'passwd', 'pwd',
  'token', 'authtoken', 'sessiontoken', 'csrftoken', 'idtoken',
  'accesstoken', 'refreshtoken', 'bearertoken',
  'secret', 'clientsecret', 'apisecret', 'webhooksecret',
  'apikey', 'api_key', 'xapikey', 'authkey',
  'privatekey', 'encryptionkey', 'signingkey',
  'authorization', 'cookie', 'setcookie',
  'credentials', 'credential',
  // PII the analytics DB should never see
  'email', 'phone', 'fullname', 'username',
  'message', 'prompt', 'response', 'content',
]);

const REDACTED = '[REDACTED]';

const normalizeKey = (key: string): string => key.toLowerCase().replace(/[_-]/g, '');

const redact = (value: unknown, depth = 0): unknown => {
  if (depth > 5) return '[MaxDepth]';
  if (value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));

  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEYS.has(normalizeKey(key))) {
      result[key] = REDACTED;
    } else {
      result[key] = redact(val, depth + 1);
    }
  }
  return result;
};

// ── Public API ─────────────────────────────────────────────────────────────

/**
 * Record an analytics event. Async/fire-and-forget — never throws, never blocks.
 *
 * @param type       The event type (see EventType union for the catalog)
 * @param payload    Structured data. Sensitive keys are auto-redacted.
 * @param options    Optional level + correlation IDs (user_id, session_id, request_id)
 */
const record = (
  type: EventType,
  payload: Record<string, unknown> = {},
  options: EventOptions = {},
): void => {
  const cleanPayload = redact(payload) as Record<string, unknown>;

  dispatchEvent({
    type,
    level: options.level ?? 'info',
    user_id: options.user_id ?? null,
    session_id: options.session_id ?? null,
    request_id: options.request_id ?? null,
    payload: cleanPayload,
    ts: new Date(),
  });
};

export const event = { record };
