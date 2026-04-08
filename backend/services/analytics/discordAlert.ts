// services/analytics/discordAlert.ts
// Discord webhook poster for error alerts. Graceful no-op if DISCORD_ERROR_WEBHOOK is not set.
//
// Rate limiting: in-memory map prevents the same fingerprint from firing more than once
// per FINGERPRINT_COOLDOWN_MS (5 minutes). Plus a global cap of MAX_ALERTS_PER_MINUTE
// to prevent spam during incidents.

import { createLogger } from '../../utils/logger.js';

const log = createLogger('ANALYTICS');

const FINGERPRINT_COOLDOWN_MS = 5 * 60 * 1000;  // 5 minutes
const MAX_ALERTS_PER_MINUTE = 10;
const DISCORD_TIMEOUT_MS = 5_000;

export interface DiscordAlertPayload {
  title: string;
  message: string;
  fingerprint?: string;
  route?: string;
  userId?: string;
  stack?: string;
}

const recentFingerprints = new Map<string, number>();    // fingerprint → last alert ts
let alertsThisMinute = 0;
let minuteWindowStart = Date.now();

const checkRateLimit = (fingerprint?: string): boolean => {
  const now = Date.now();

  // Reset minute window
  if (now - minuteWindowStart > 60_000) {
    minuteWindowStart = now;
    alertsThisMinute = 0;
  }
  if (alertsThisMinute >= MAX_ALERTS_PER_MINUTE) {
    return false;
  }

  // Per-fingerprint cooldown
  if (fingerprint) {
    const lastAlert = recentFingerprints.get(fingerprint);
    if (lastAlert && now - lastAlert < FINGERPRINT_COOLDOWN_MS) {
      return false;
    }
    recentFingerprints.set(fingerprint, now);

    // Cleanup old entries periodically
    if (recentFingerprints.size > 200) {
      const cutoff = now - FINGERPRINT_COOLDOWN_MS;
      for (const [fp, ts] of recentFingerprints) {
        if (ts < cutoff) recentFingerprints.delete(fp);
      }
    }
  }

  alertsThisMinute += 1;
  return true;
};

/**
 * Send an alert to the configured Discord webhook. No-op if webhook URL not set.
 * Async/fire-and-forget. Never throws.
 */
export const sendDiscordAlert = async (payload: DiscordAlertPayload): Promise<void> => {
  const webhookUrl = process.env.DISCORD_ERROR_WEBHOOK;
  if (!webhookUrl) return;

  if (!checkRateLimit(payload.fingerprint)) return;

  const fields: Array<{ name: string; value: string; inline?: boolean }> = [];
  if (payload.route)       fields.push({ name: 'Route', value: payload.route, inline: true });
  if (payload.userId)      fields.push({ name: 'User',  value: payload.userId.slice(0, 12), inline: true });
  if (payload.fingerprint) fields.push({ name: 'Fingerprint', value: payload.fingerprint, inline: true });

  // Truncate stack to fit Discord embed limits (1024 chars per field)
  const stackPreview = payload.stack ? payload.stack.split('\n').slice(0, 6).join('\n').slice(0, 1000) : null;
  if (stackPreview) {
    fields.push({ name: 'Stack', value: '```\n' + stackPreview + '\n```', inline: false });
  }

  const body = {
    embeds: [{
      title: payload.title,
      description: payload.message.slice(0, 2000),
      color: 15158332,  // red
      fields,
      footer: { text: `Crux Backend • ${process.env.NODE_ENV || 'dev'}` },
      timestamp: new Date().toISOString(),
    }],
  };

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), DISCORD_TIMEOUT_MS);

    const response = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    clearTimeout(timeout);

    if (!response.ok) {
      log.warn(`Discord webhook returned ${response.status}`);
    }
  } catch (err) {
    log.warn('Discord webhook failed:', (err as Error)?.message || err);
    // Never throw — alerting failure must not crash the backend
  }
};
