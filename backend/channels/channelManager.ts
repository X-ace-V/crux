// channels/channelManager.ts
// Runs the user's own channel connections inside the local backend: starts the
// configured ones at boot, connects/disconnects them from the desktop settings,
// and keeps a status (connected / error) per channel.

import type { ChannelAdapter, ChannelType } from '../types/channel.js';
import { registerAdapter, removeAdapter, getOwnedAdapter, LOCAL_OWNER } from './channelRouter.js';
import { loadChannelConfig, saveChannelConfig, updateChannelPub, clearChannelConfig, channelFilePath } from './channelConfig.js';
import { clearPairingCode, createPairingCode, type PairableChannel } from './channelPairing.js';
import { TelegramService } from './telegram/telegramService.js';
import { DiscordService, DiscordLoginError, CLOSE_AUTH_FAILED, CLOSE_DISALLOWED_INTENTS } from './discord/discordService.js';
import { WhatsAppService } from './whatsapp/whatsappService.js';
import { getUserPaths } from '../config.js';
import { getLocalIdentity } from '../auth/localTokenValidator.js';
import fs from 'fs';
import { sendSSE } from '../services/sse.js';
import { createLogger, errMsg } from '../utils/logger.js';

const log = createLogger('CHANNEL');

export type ChannelState = 'off' | 'connecting' | 'connected' | 'error';

interface StateEntry {
  state: ChannelState;
  error?: string;
}

const CHANNELS: ChannelType[] = ['telegram', 'discord', 'whatsapp'];
const RETRY_MS = 60_000;

const states = new Map<ChannelType, StateEntry>();
const locks = new Map<ChannelType, Promise<unknown>>();

// One start/connect/disconnect at a time per channel: a Disconnect (or a second
// Connect) waits for a starting bot instead of racing it and orphaning a poller.
const serialized = <T>(channel: ChannelType, fn: () => Promise<T>): Promise<T> => {
  const run = (locks.get(channel) ?? Promise.resolve()).then(fn, fn);
  locks.set(channel, run.catch(() => {}));
  return run;
};
const retryTimers = new Map<ChannelType, NodeJS.Timeout>();

// Each start step is bounded, and stop/disconnect cancel a pending one, so a hung network
// call (telegraf's getMe waits up to 500 s) never holds the channel's queue or shutdown.
const START_TIMEOUT_MS = 30_000;
const STOP_TIMEOUT_MS = 3_000;
const cancelStarts = new Map<ChannelType, () => void>();
const startBounded = async (channel: ChannelType, svc: ChannelAdapter): Promise<void> => {
  let cancel = () => {};
  let timer: NodeJS.Timeout | undefined;
  const init = svc.initialize();
  init.catch(() => {}); // a late failure after a cancel/timeout has no one to report to
  cancelStarts.set(channel, () => cancel());
  try {
    await Promise.race([
      init,
      new Promise<never>((_, reject) => { cancel = () => reject(new ChannelSetupError(`${label(channel)} was stopped while it was starting.`)); }),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${label(channel)} did not answer in time`)), START_TIMEOUT_MS).unref(); }),
    ]);
  } catch (err) {
    void withTimeout(svc.shutdown(), STOP_TIMEOUT_MS);
    throw err;
  } finally {
    clearTimeout(timer);
    cancelStarts.delete(channel);
  }
};
// Starts queued before a disconnect/stop are dropped too, not run after it (each could hang 30 s).
const generation = new Map<ChannelType, number>();
const queuedStart = (channel: ChannelType, fn: () => Promise<void>, quiet = false): Promise<void> => {
  const gen = generation.get(channel) ?? 0;
  return serialized(channel, async () => {
    if ((generation.get(channel) ?? 0) === gen) return fn();
    if (!quiet) throw new ChannelSetupError(`${label(channel)} was stopped while it was starting.`);
  });
};
const cancelStart = (channel: ChannelType): void => {
  generation.set(channel, (generation.get(channel) ?? 0) + 1);
  cancelStarts.get(channel)?.();
};
const withTimeout = (p: Promise<unknown>, ms: number): Promise<unknown> =>
  Promise.race([p.catch((err) => log.warn(`channel stop failed: ${errMsg(err)}`)), new Promise((r) => setTimeout(r, ms).unref())]);

// Tests point Telegram / Discord at fakes on loopback.
let telegramApiRoot: string | undefined;
export const setTelegramApiRootForTests = (root: string | undefined): void => { telegramApiRoot = root; };
let discordRestApi: string | undefined;
let discordReadyTimeoutMs: number | undefined;
export const setDiscordRestApiForTests = (api: string | undefined, readyTimeoutMs?: number): void => { discordRestApi = api; discordReadyTimeoutMs = readyTimeoutMs; };

/** Errors with a message that is safe and useful to show in the desktop. */
export class ChannelSetupError extends Error {}

const setState = (channel: ChannelType, state: ChannelState, error?: string): void => {
  states.set(channel, { state, error });
  sendSSE('channels_changed', { channel, state });
};

const friendlyError = (channel: ChannelType, err: unknown): { message: string; retry: boolean } => {
  if (err instanceof ChannelSetupError) return { message: err.message, retry: false };
  if (err instanceof DiscordLoginError) {
    if (err.code === 'TokenInvalid' || err.code === CLOSE_AUTH_FAILED) {
      return { message: 'Discord rejected the bot token. Reset it in the Developer Portal (Bot > Reset Token) and paste the new one.', retry: false };
    }
    if (err.code === CLOSE_DISALLOWED_INTENTS) {
      return { message: 'Turn on Message Content Intent in the Developer Portal (Bot > Privileged Gateway Intents), then connect again.', retry: false };
    }
  }
  const code = (err as { response?: { error_code?: number } })?.response?.error_code;
  const msg = errMsg(err);
  if (channel === 'telegram' && (code === 401 || code === 404 || /401|Unauthorized|Not Found/i.test(msg))) {
    return { message: 'Telegram rejected the bot token. Copy it again from @BotFather.', retry: false };
  }
  if (channel === 'telegram' && (code === 409 || /409|Conflict/i.test(msg))) {
    return { message: 'Another program is already running this bot (Telegram allows one at a time). Stop it, then reconnect.', retry: true };
  }
  return { message: `Couldn't reach ${label(channel)}: ${msg}`, retry: true };
};

// A failed Connect with nothing saved leaves the channel off (the 400 carries the message);
// a saved channel shows the error.
const connectFailed = (channel: ChannelType, message: string): void => {
  if (loadChannelConfig(channel)) setState(channel, 'error', message);
  else setState(channel, 'off');
};

const label = (channel: ChannelType): string => channel[0].toUpperCase() + channel.slice(1);

// ── Telegram ──

interface TelegramPub {
  botUsername: string;
  pairedUserId?: string;
  pairedName?: string;
  // Sender-chosen display name can be faked; handle + id let the owner spot an impostor.
  pairedHandle?: string;
}
interface TelegramSecrets {
  botToken: string;
}

const TELEGRAM_TOKEN_RE = /^\d{5,}:[A-Za-z0-9_-]{30,}$/;

const startTelegram = async (botToken: string, pub: TelegramPub): Promise<TelegramService> => {
  const svc = new TelegramService(botToken, LOCAL_OWNER, {
    pairedUserId: pub.pairedUserId,
    apiRoot: telegramApiRoot,
    onPaired: (pairedUserId, pairedName, pairedHandle) => {
      updateChannelPub<TelegramPub>('telegram', { pairedUserId, pairedName, pairedHandle });
      clearPairingCode('telegram');
      sendSSE('channels_changed', { channel: 'telegram', paired: true });
    },
    onStatus: (state, error) => setState('telegram', state, error ? friendlyError('telegram', new Error(error)).message : undefined),
  });
  await startBounded('telegram', svc);
  registerAdapter(svc);
  return svc;
};

export const connectTelegram = (rawToken: unknown): Promise<void> => queuedStart('telegram', () => connectTelegramNow(rawToken));

const connectTelegramNow = async (rawToken: unknown): Promise<void> => {
  const botToken = typeof rawToken === 'string' ? rawToken.trim() : '';
  if (!TELEGRAM_TOKEN_RE.test(botToken)) {
    throw new ChannelSetupError('That does not look like a bot token. @BotFather sends one like 123456789:AAH...');
  }
  const prev = loadChannelConfig<TelegramPub, TelegramSecrets>('telegram');
  // Same bot: keep the pairing. A different bot starts unpaired.
  const pub: TelegramPub = prev?.secrets.botToken === botToken ? prev.pub : { botUsername: '' };
  await stopChannel('telegram');
  setState('telegram', 'connecting');
  try {
    const svc = await startTelegram(botToken, pub);
    saveChannelConfig<TelegramPub, TelegramSecrets>('telegram', {
      pub: { ...pub, botUsername: svc.getBotUsername() },
      secrets: { botToken },
    });
  } catch (err) {
    const { message } = friendlyError('telegram', err);
    connectFailed('telegram', message);
    throw new ChannelSetupError(message);
  }
};

// ── Discord ──

interface DiscordPub {
  botUsername: string;
  botId?: string;
  pairedUserId?: string;
  pairedName?: string;
  // Sender-chosen display name can be faked; handle + id let the owner spot an impostor.
  pairedHandle?: string;
}
interface DiscordSecrets {
  botToken: string;
}

// Three base64url parts: user id, timestamp, HMAC.
const DISCORD_TOKEN_RE = /^[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{20,}$/;

const startDiscord = async (botToken: string, pub: DiscordPub): Promise<DiscordService> => {
  const svc = new DiscordService(botToken, LOCAL_OWNER, {
    pairedUserId: pub.pairedUserId,
    restApi: discordRestApi,
    readyTimeoutMs: discordReadyTimeoutMs,
    onPaired: (pairedUserId, pairedName, pairedHandle) => {
      updateChannelPub<DiscordPub>('discord', { pairedUserId, pairedName, pairedHandle });
      clearPairingCode('discord');
      sendSSE('channels_changed', { channel: 'discord', paired: true });
    },
    onStatus: (state, error) => setState('discord', state, error),
  });
  await startBounded('discord', svc);
  registerAdapter(svc);
  return svc;
};

export const connectDiscord = (rawToken: unknown): Promise<void> => queuedStart('discord', () => connectDiscordNow(rawToken));

const connectDiscordNow = async (rawToken: unknown): Promise<void> => {
  const botToken = typeof rawToken === 'string' ? rawToken.trim().replace(/^Bot\s+/i, '') : '';
  if (!DISCORD_TOKEN_RE.test(botToken)) {
    throw new ChannelSetupError('That does not look like a bot token. Copy it from the Developer Portal: your app > Bot > Reset Token.');
  }
  const prev = loadChannelConfig<DiscordPub, DiscordSecrets>('discord');
  const pub: DiscordPub = prev?.secrets.botToken === botToken ? prev.pub : { botUsername: '' };
  await stopChannel('discord');
  setState('discord', 'connecting');
  try {
    const svc = await startDiscord(botToken, pub);
    saveChannelConfig<DiscordPub, DiscordSecrets>('discord', {
      pub: { ...pub, botUsername: svc.getBotUsername(), botId: svc.getBotId() },
      secrets: { botToken },
    });
  } catch (err) {
    const { message } = friendlyError('discord', err);
    connectFailed('discord', message);
    throw new ChannelSetupError(message);
  }
};

// ── WhatsApp ──
// No secrets in the config: the session lives in the baileys auth dir (0700/0600).
// The config only records that a phone is linked, so boot knows to reconnect.

interface WhatsAppPub {
  phone: string;
  name: string;
}

const whatsappAuthDir = (): string => getUserPaths(getLocalIdentity().slug).whatsappAuthDir;

const startWhatsApp = async (): Promise<WhatsAppService> => {
  const svc = new WhatsAppService(LOCAL_OWNER, whatsappAuthDir(), {
    onStatus: (state, error) => setState('whatsapp', state, error),
    onLinked: (phone, name) => {
      try {
        saveChannelConfig<WhatsAppPub, Record<string, never>>('whatsapp', { pub: { phone, name }, secrets: {} });
      } catch (err) {
        log.warn(`whatsapp link not saved (boot won't reconnect): ${errMsg(err)}`);
      }
      sendSSE('channels_changed', { channel: 'whatsapp', paired: true });
    },
    onLoggedOut: () => {
      try { clearChannelConfig('whatsapp'); } catch (err) { log.warn(`whatsapp config not cleared: ${errMsg(err)}`); }
    },
  });
  await startBounded('whatsapp', svc);
  registerAdapter(svc);
  return svc;
};

/** Starts the socket; the QR (when not linked yet) shows up in getWhatsAppQR(). */
export const connectWhatsApp = (): Promise<void> => queuedStart('whatsapp', async () => {
  if (getOwnedAdapter(LOCAL_OWNER, 'whatsapp')?.isConnected()) return;
  await stopChannel('whatsapp');
  setState('whatsapp', 'connecting');
  try {
    await startWhatsApp();
  } catch (err) {
    await stopChannel('whatsapp');
    const message = `Couldn't start WhatsApp: ${errMsg(err)}`;
    setState('whatsapp', 'error', message);
    throw new ChannelSetupError(message);
  }
});

export const getWhatsAppQR = (): { status: 'disabled' | 'connected' | 'waiting' | 'error'; qr?: string; error?: string } => {
  const svc = getOwnedAdapter(LOCAL_OWNER, 'whatsapp') as WhatsAppService | undefined;
  const st = states.get('whatsapp');
  if (st?.state === 'error') return { status: 'error', error: st.error };
  if (!svc) return { status: 'disabled' };
  if (svc.isConnected()) return { status: 'connected' };
  return { status: 'waiting', qr: svc.getQR() ?? undefined };
};

// ── Lifecycle ──

const startFromConfig = (channel: ChannelType): Promise<void> => queuedStart(channel, () => startFromConfigNow(channel), true);

const startFromConfigNow = async (channel: ChannelType): Promise<void> => {
  retryTimers.delete(channel);
  if (getOwnedAdapter(LOCAL_OWNER, channel)) return; // a connect got there first
  const cfg = loadChannelConfig<any, any>(channel);
  if (!cfg) return;
  const start: Partial<Record<ChannelType, () => Promise<unknown>>> = {
    telegram: () => startTelegram(cfg.secrets.botToken, cfg.pub),
    discord: () => startDiscord(cfg.secrets.botToken, cfg.pub),
    whatsapp: () => startWhatsApp(),
  };
  if (!start[channel]) return;
  setState(channel, 'connecting');
  try {
    await start[channel]!();
  } catch (err) {
    const { message, retry } = friendlyError(channel, err);
    log.warn(`${channel} did not start: ${message}`);
    setState(channel, 'error', message);
    if (retry) retryTimers.set(channel, setTimeout(() => void startFromConfig(channel), RETRY_MS).unref());
  }
};

// The email channel was removed; delete its leftover config (it holds an encrypted mailbox password).
const removeLegacyEmailFiles = (): void => {
  try {
    const cfg = channelFilePath('email-config.json');
    if (!fs.existsSync(cfg)) return;
    fs.rmSync(cfg, { force: true });
    fs.rmSync(channelFilePath('email-seen.json'), { force: true });
    log.info('removed leftover email channel config');
  } catch (err) {
    log.warn(`leftover email channel config not removed: ${errMsg(err)}`);
  }
};

export const startConfiguredChannels = async (): Promise<void> => {
  removeLegacyEmailFiles();
  await Promise.all(CHANNELS.map((c) => startFromConfig(c)));
};

const stopChannel = async (channel: ChannelType): Promise<void> => {
  const timer = retryTimers.get(channel);
  if (timer) clearTimeout(timer);
  retryTimers.delete(channel);
  const adapter = getOwnedAdapter(LOCAL_OWNER, channel);
  if (adapter) {
    removeAdapter(LOCAL_OWNER, channel);
    await withTimeout(adapter.shutdown(), STOP_TIMEOUT_MS);
  }
  states.set(channel, { state: 'off' });
};

// Backend shutdown waits on this: at most a few seconds even if a queued step is stuck
// (the stops stay queued and still run).
export const stopAllChannels = async (): Promise<void> => {
  CHANNELS.forEach(cancelStart);
  await withTimeout(Promise.all(CHANNELS.map((c) => serialized(c, () => stopChannel(c)))), STOP_TIMEOUT_MS + 2_000);
};

/** Stop the channel and forget its credentials and pairing. Throws if the wipe failed. */
export const disconnectChannel = (channel: ChannelType): Promise<void> => (cancelStart(channel), serialized(channel, async () => {
  // WhatsApp: unlink the device on the phone too (best effort), not just stop.
  const wa = channel === 'whatsapp' ? getOwnedAdapter(LOCAL_OWNER, 'whatsapp') as WhatsAppService | undefined : undefined;
  if (wa) {
    await withTimeout(wa.logout(), STOP_TIMEOUT_MS);
  }
  await stopChannel(channel);
  if (channel === 'telegram' || channel === 'discord') clearPairingCode(channel);
  try {
    clearChannelConfig(channel);
    if (channel === 'whatsapp') fs.rmSync(whatsappAuthDir(), { recursive: true, force: true });
  } catch (err) {
    throw new ChannelSetupError(`Stopped ${label(channel)}, but couldn't delete its saved credentials: ${errMsg(err)}`);
  }
  sendSSE('channels_changed', { channel, state: 'off' });
}));

export const newPairingCode = (channel: PairableChannel): { code: string; expiresAt: number; botUsername: string; botId?: string } => {
  const adapter = getOwnedAdapter(LOCAL_OWNER, channel) as (ChannelAdapter & { getBotUsername(): string; getBotId?(): string }) | undefined;
  if (!adapter?.isConnected()) throw new ChannelSetupError(`Connect your ${label(channel)} bot first.`);
  return { ...createPairingCode(channel), botUsername: adapter.getBotUsername(), botId: adapter.getBotId?.() };
};

export interface ChannelStatus {
  configured: boolean;
  state: ChannelState;
  error?: string;
  botUsername?: string;
  paired?: boolean;
  pairedName?: string;
  pairedHandle?: string;
  pairedId?: string;
  phone?: string;
}

export const getChannelsStatus = (): Record<string, ChannelStatus> => {
  const out: Record<string, ChannelStatus> = {};
  for (const channel of ['telegram', 'discord'] as const) {
    const cfg = loadChannelConfig<TelegramPub, TelegramSecrets>(channel);
    out[channel] = {
      configured: !!cfg,
      ...(states.get(channel) ?? { state: 'off' }),
      botUsername: cfg?.pub.botUsername,
      paired: !!cfg?.pub.pairedUserId,
      pairedName: cfg?.pub.pairedName,
      pairedHandle: cfg?.pub.pairedHandle,
      pairedId: cfg?.pub.pairedUserId,
    };
  }
  const wa = loadChannelConfig<WhatsAppPub, Record<string, never>>('whatsapp');
  out.whatsapp = {
    configured: !!wa,
    ...(states.get('whatsapp') ?? { state: 'off' }),
    phone: wa?.pub.phone,
    pairedName: wa?.pub.name,
  };
  return out;
};
