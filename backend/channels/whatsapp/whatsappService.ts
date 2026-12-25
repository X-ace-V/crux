// channels/whatsapp/whatsappService.ts
// WhatsApp adapter using Baileys (WhiskeySockets/Baileys).
// One instance per Crux user — each user pairs their own phone and gets an
// isolated auth dir inside their own slug folder:
// Crux/<slug>/channels/whatsapp-auth/ (getUserPaths). Keyed by slug, not
// cruxUserId — identity rotation (local cuid → cloud-paired id) must not
// orphan the phone pairing.

import fs from 'fs';
import path from 'path';
import { sendSSE } from '../../services/sse.js';
import { sendChannelError } from '../errors/channelErrors.js';
import type { ChannelAdapter, ChannelMessage, ChannelType, MenuItem } from '../../types/channel.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('WHATSAPP');

// Delete a user's on-disk pairing by slug. Used on disconnect so a reconnect
// always starts from a fresh QR — robust even when no adapter is loaded in
// memory (adapter.logout() only wipes when the adapter exists in this process).
const RECONNECT_BASE_DELAY_MS = 1_000;
const RECONNECT_BACKOFF_MULTIPLIER = 1.5;
const MAX_RECONNECT_DELAY_MS = 30_000;
// Baileys kills the socket with stream error 515 right after a successful QR
// pairing — a restart is mandatory and the creds are already saved, so
// reconnect near-instantly instead of burning a backoff slot.
const PAIRING_RESTART_DELAY_MS = 500;
// An unscanned QR cycle (~6 rotations, ~2 min) closes with 408. Keep cycling
// only while the QR endpoint is actually being polled (modal open) — without
// this gate the adapter spins QR codes into the void for 10 backoff rounds.
const QR_VIEWER_STALE_MS = 90_000;

// ── Liveness Configuration ──
// Baileys lands in a zombie state on NAT idle-eviction / OS sleep-resume /
// reverse-proxy timeout — `connection === 'open'` stays true while the socket
// is dead. We coax the transport every PROBE_INTERVAL and bail out on either
// silence past STALE_THRESHOLD or repeated probe failures; the existing
// reconnect machinery rebuilds the socket.
const LIVENESS_PROBE_INTERVAL_MS = 60_000;
const LIVENESS_STALE_THRESHOLD_MS = 180_000;
const LIVENESS_PROBE_TIMEOUT_MS = 10_000;
const LIVENESS_MAX_PROBE_FAILURES = 2;
const FIRST_CONNECT_TIMEOUT_MS = 30_000;

// ── Baileys log noise ──
// Baileys emits these warns on every inbound presence update from a contact
// whose pushName hasn't been cached yet. On a phone with many active chats
// they fire hundreds of times per minute and drown out real warnings — they
// carry no diagnostic value (the library already drops the update internally).
const BAILEYS_NOISE_PATTERNS: RegExp[] = [
  /no name present/i,
  // App-state sync failures: old mutations on WhatsApp's servers reference
  // sync keys this session never received (typical after re-pairing or a
  // wiped auth dir — Render's disk is ephemeral across deploys). Baileys
  // parks the collection and retries on every reconnect, dumping a stack
  // trace per collection. Messaging is unaffected — see the one-time
  // breadcrumb in noteDroppedBaileysLog.
  /failed to find key .* to decode mutation/i,
  /blocked on missing key/i,
];

const isBaileysNoise = (args: unknown[]): boolean => {
  for (const arg of args) {
    if (typeof arg === 'string' && BAILEYS_NOISE_PATTERNS.some((re) => re.test(arg))) {
      return true;
    }
    if (arg && typeof arg === 'object') {
      const msg = (arg as { msg?: unknown }).msg;
      if (typeof msg === 'string' && BAILEYS_NOISE_PATTERNS.some((re) => re.test(msg))) {
        return true;
      }
    }
  }
  return false;
};

// One concise breadcrumb the first time app-state sync noise is dropped, so
// the condition stays discoverable without per-collection stack traces.
let appStateNoticeShown = false;
const APP_STATE_NOISE = /blocked on missing key|failed to find key/i;
const noteDroppedBaileysLog = (args: unknown[]): void => {
  if (appStateNoticeShown) return;
  if (!args.some((a) => typeof a === 'string' && APP_STATE_NOISE.test(a))) return;
  appStateNoticeShown = true;
  log.warn('App-state sync keys missing - chat metadata sync parked (messaging unaffected). Re-link WhatsApp to resync cleanly.');
};

const baileysWarn = (...args: any[]): void => {
  if (isBaileysNoise(args)) { noteDroppedBaileysLog(args); return; }
  log.warn('Baileys:', ...args);
};

const baileysError = (...args: any[]): void => {
  if (isBaileysNoise(args)) { noteDroppedBaileysLog(args); return; }
  log.error('Baileys:', ...args);
};

// Baileys is a CJS library; dynamic import for ESM compat
let makeWASocket: any;
let useMultiFileAuthState: any;
let DisconnectReason: any;
let downloadMediaMessage: any;
let fetchLatestWaWebVersion: any;

// Message timestamps come from WhatsApp's clock, connectedAt from ours: a local clock running
// ahead would drop live messages, so accept ones up to 2 min older than the connect time.
export const CONNECT_SKEW_GRACE_S = 120;
// null (not undefined) tells Baileys not to build a link preview, which would make the backend
// fetch every URL in an agent reply.
const NO_LINK_PREVIEW = null;

// Crux is linked as the owner's own device, so in "Message yourself" its messages sit on the
// sent side next to the owner's. Every message Crux sends starts with this header line.
export const CRUX_LABEL = '🤖 *Crux*';
const labelled = (text?: string) => (text ? `${CRUX_LABEL}\n${text}` : CRUX_LABEL);
// The router's progress lines (channelProgress.ts sendOrEditStatus). WhatsApp gets them through
// sendTextMessage, so they share one placeholder per chat that the reply is edited into.
const STATUS_TEXT = /^_(Thinking\.\.\.|Running: .*\.\.\.|Delegating to .*)_$/s;
// WhatsApp accepts edits for 15 minutes after sending; past that, send the reply as a new message.
const PLACEHOLDER_EDIT_WINDOW_MS = 13 * 60_000;
type Placeholder = { key: any; sentAt: number };

const loadBaileys = async () => {
  const baileys = await import('baileys');
  makeWASocket = baileys.makeWASocket;
  useMultiFileAuthState = baileys.useMultiFileAuthState;
  DisconnectReason = baileys.DisconnectReason;
  downloadMediaMessage = baileys.downloadMediaMessage;
  fetchLatestWaWebVersion = baileys.fetchLatestWaWebVersion;
};

// WhatsApp answers 405 to a WA Web version it considers too old, so ask web.whatsapp.com
// (GET /sw.js) for the current one. On any failure Baileys returns its baked-in version.
const WA_VERSION_LOOKUP_TIMEOUT_MS = 5_000;

// Close codes a retry can't fix: stop and tell the user instead of reconnecting.
const FATAL_CLOSE_MESSAGES: Record<number, string> = {
  405: 'WhatsApp refused this version of Crux. Update Crux.', // WA Web client version too old
  403: 'WhatsApp blocked this login. Check the account in the WhatsApp app, then connect again.',
  411: 'WhatsApp needs multi-device for this account. Update WhatsApp on your phone, then connect again.',
  // Not 500 (badSession): Baileys documents it as a server error WA Web retries with the same creds.
};

// WhatsApp's lid addressing hides phone numbers: remoteJid arrives as
// '...@lid' with the real '...@s.whatsapp.net' jid in remoteJidAlt. All
// channel-link rows are keyed by phone jid, so resolve to it — otherwise a
// linked sender on a lid chat looks like a stranger and gets dropped.
const resolveSenderJid = (key: { remoteJid?: string | null; remoteJidAlt?: string | null }): string => {
  const remoteJid = key.remoteJid || '';
  if (remoteJid.endsWith('@lid') && key.remoteJidAlt) return key.remoteJidAlt;
  return remoteJid;
};

// '15551234567:5@s.whatsapp.net' -> '15551234567@s.whatsapp.net' (drop the device suffix).
const bareJid = (jid?: string | null): string => {
  const [user, server] = (jid || '').split('@');
  return user && server ? `${user.split(':')[0]}@${server}` : '';
};

// Owner-only, 0700 dir / 0600 files: these files ARE the logged-in WhatsApp session.
export const lockDown = (dir: string): void => {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(path.dirname(dir), 0o700); // the channels dir
  fs.chmodSync(dir, 0o700);
  for (const f of fs.readdirSync(dir)) {
    try { fs.chmodSync(`${dir}/${f}`, 0o600); } catch { /* raced with a rewrite */ }
  }
};

export interface WhatsAppOptions {
  onStatus?: (state: 'connected' | 'error', error?: string) => void;
  /** Phone linked (first 'open'): phone number + WhatsApp name. */
  onLinked?: (phone: string, name: string) => void;
  /** The phone removed this linked device; the auth dir is already wiped. */
  onLoggedOut?: () => void;
}

const mimeToExt = (mimetype: string): string => {
  const map: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/svg+xml': 'svg',
    'application/pdf': 'pdf',
    'text/plain': 'txt',
    'application/json': 'json',
    'application/zip': 'zip',
    'application/msword': 'doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
    'application/vnd.ms-excel': 'xls',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
    'text/csv': 'csv',
  };
  return map[mimetype] || 'bin';
};

export class WhatsAppService implements ChannelAdapter {
  channelType: ChannelType = 'whatsapp';
  readonly ownerCruxUserId: string;
  private readonly authDir: string;

  onMessage: ((msg: ChannelMessage) => void) | null = null;
  onButtonPress: ((userId: string, buttonId: string) => void) | null = null;

  private socket: any = null;
  /** Unix seconds when the current socket was created; older notify messages are offline-queue replays. */
  connectedAt = 0;
  private connected = false;
  private currentQR: string | null = null;
  private lastQrFetchAt = 0;
  private reconnectAttempts = 0;
  private maxReconnectAttempts = 10;
  private shuttingDown = false;
  private initializing = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  // ── Liveness state ──
  private livenessTimer: ReturnType<typeof setInterval> | null = null;
  private livenessProbeFailures = 0;
  private lastSocketActivityAt = 0;
  // Resolvers waiting for the first 'open' (or terminal failure). Drained on
  // both outcomes so whenConnected() never hangs past a real boot result.
  private firstConnectResolvers: Array<(ok: boolean) => void> = [];

  // Menu lifecycle: sendMenu() stores items → numbered text reply triggers onButtonPress → any other message clears
  private pendingMenus = new Map<string, MenuItem[]>();

  private readonly options: WhatsAppOptions;
  // The linked account's own jids (phone + lid form). Only its "Message yourself"
  // chat drives the agent.
  private ownJids = new Set<string>();
  private selfJid = '';
  // Ids of messages this socket sent, so our replies in the self chat never loop back.
  private sentIds = new Set<string>();
  // Per chat: the "Thinking..." placeholder (resolves to null if its send failed).
  private placeholders = new Map<string, Promise<Placeholder | null>>();
  // When the owner's latest message arrived: a placeholder sent before it belongs to an earlier turn.
  private lastOwnerMessageAt = 0;
  // Whether the WA Web version came from a live lookup (a 405 is then fatal) or the baked-in fallback.
  private waVersionIsLatest = false;

  constructor(ownerCruxUserId: string, authDir: string, options: WhatsAppOptions = {}) {
    this.ownerCruxUserId = ownerCruxUserId;
    this.authDir = authDir;
    this.options = options;
  }

  /** Only the owner's own number (its self chat). Everyone else is dropped. */
  isAuthorizedSender(channelUserId: string): boolean {
    return !!this.selfJid && channelUserId === this.selfJid;
  }

  getPhone(): string {
    return this.selfJid.split('@')[0];
  }

  isConnected(): boolean {
    if (!this.connected) return false;
    // `this.connected` flips true on first 'open' but Baileys won't fire
    // 'close' for a zombie socket — fall back to activity freshness so the
    // status API and bridge route see honest state.
    if (this.lastSocketActivityAt === 0) return true;
    return Date.now() - this.lastSocketActivityAt < LIVENESS_STALE_THRESHOLD_MS;
  }

  getQR(): string | null {
    // Polled by the /qr route while the connect modal is open — the freshness
    // of this timestamp is what keeps unscanned-QR regeneration alive.
    this.lastQrFetchAt = Date.now();
    return this.currentQR;
  }

  // initialize() resolves before the first 'open' event fires — callers that
  // need actual connectivity (boot-time resurrection) await this. Resolves
  // true on first 'open', false on timeout or terminal failure.
  whenConnected(timeoutMs: number = FIRST_CONNECT_TIMEOUT_MS): Promise<boolean> {
    if (this.connected) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      const settle = (ok: boolean) => {
        clearTimeout(timer);
        const idx = this.firstConnectResolvers.indexOf(settle);
        if (idx >= 0) this.firstConnectResolvers.splice(idx, 1);
        resolve(ok);
      };
      const timer = setTimeout(() => settle(false), timeoutMs);
      this.firstConnectResolvers.push(settle);
    });
  }

  async initialize(): Promise<void> {
    if (this.initializing) {
      log.warn('Already initializing - skipping duplicate call');
      return;
    }
    this.initializing = true;
    this.shuttingDown = false;

    if (this.socket) {
      try { this.socket.ev.removeAllListeners(); } catch {}
      try { this.socket.end(undefined); } catch {}
      this.socket = null;
    }

    log.info('Initializing...');

    try {
      await loadBaileys();
    } catch (err) {
      this.initializing = false;
      this.drainFirstConnectResolvers(false);
      log.error('Failed to load Baileys:', err);
      sendChannelError('whatsapp', 'INIT_FAILED');
      throw err;
    }

    // Auth state read can throw on disk errors.
    // Previously unprotected — left initializing=true forever, locking out
    // every subsequent /connect with "Already initializing".
    let authState: any;
    let saveCreds: () => Promise<void>;
    try {
      lockDown(this.authDir);
      let save: () => Promise<void>;
      ({ state: authState, saveCreds: save } = await useMultiFileAuthState(this.authDir));
      saveCreds = async () => { await save(); lockDown(this.authDir); };
    } catch (err) {
      this.initializing = false;
      this.drainFirstConnectResolvers(false);
      log.error('Failed to read Baileys auth state:', err);
      sendChannelError('whatsapp', 'INIT_FAILED');
      throw err;
    }

    const { version, isLatest } = await fetchLatestWaWebVersion({ signal: AbortSignal.timeout(WA_VERSION_LOOKUP_TIMEOUT_MS), redirect: 'error' });
    this.waVersionIsLatest = isLatest;
    if (!isLatest) log.warn(`WA Web version lookup failed - using the version baked into Baileys (${version.join('.')})`);

    if (this.shuttingDown) { this.initializing = false; throw new Error('WhatsApp was stopped while it was starting'); }
    this.connectedAt = Math.floor(Date.now() / 1000);
    this.socket = makeWASocket({
      version,
      auth: authState,
      browser: ['Crux AI', 'Chrome', '10.0'],
      // Suppress Baileys verbose logging; drop high-frequency noise so real
      // warnings stay visible.
      logger: {
        level: 'silent',
        info: () => {},
        debug: () => {},
        warn: baileysWarn,
        error: baileysError,
        trace: () => {},
        child: () => ({
          level: 'silent',
          info: () => {},
          debug: () => {},
          warn: baileysWarn,
          error: baileysError,
          trace: () => {},
          child: () => ({}),
        }),
      },
    });

    // Capture socket reference for closure — if initialize() is called again,
    // this closure should not trigger reconnects for the replaced socket
    const currentSocket = this.socket;

    this.socket.ev.on('connection.update', (update: any) => this.handleConnectionUpdate(update, currentSocket));

    this.socket.ev.on('creds.update', saveCreds);

    this.socket.ev.on('messages.upsert', (upsert: any) => {
      this.bumpActivity();
      void this.handleUpsert(upsert);
    });
  }

  handleConnectionUpdate(update: any, currentSocket: any): void {
      if (this.socket !== currentSocket) return;
      this.bumpActivity();

      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        this.currentQR = qr;
        log.info(`QR code generated for owner=${this.ownerCruxUserId} - scan via the app`);
        sendSSE('whatsapp_qr', { qr, ownerCruxUserId: this.ownerCruxUserId });
      }

      if (connection === 'close') {
        const wasAwaitingQrScan = this.currentQR !== null;
        this.connected = false;
        this.currentQR = null;
        this.initializing = false;
        this.stopLivenessProbe();
        this.placeholders.clear(); // a send that died with the socket must not leave its placeholder for the next turn

        // Don't reconnect if shutdown was intentional
        if (this.shuttingDown) return;

        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const reason = lastDisconnect?.error?.output?.payload?.error;

        log.info(`Connection closed: ${reason || statusCode || 'unknown'}`);

        if (statusCode === DisconnectReason?.restartRequired) {
          // Stream error 515 — fired by WhatsApp right after a successful QR
          // scan; the pairing IS complete and creds are saved, the socket just
          // has to be rebuilt. Not a failure: skip the backoff ladder.
          log.info('Pairing complete - restarting socket (Baileys 515)');
          this.reconnectAttempts = 0;
          this.scheduleReconnect(PAIRING_RESTART_DELAY_MS);
          return;
        }

        if (wasAwaitingQrScan && statusCode === DisconnectReason?.timedOut) {
          // Unscanned QR cycle expired. Regenerate only while the connect
          // modal is still polling /qr — otherwise stop instead of spinning
          // QR codes (and reconnect attempts) into the void.
          if (Date.now() - this.lastQrFetchAt < QR_VIEWER_STALE_MS) {
            log.info('QR expired unscanned - generating a fresh one (viewer still polling)');
            this.reconnectAttempts = 0;
            this.scheduleReconnect(RECONNECT_BASE_DELAY_MS);
          } else {
            log.info('QR expired with no active viewer - pausing pairing until the next connect');
            sendSSE('whatsapp_status', { status: 'qr_timeout', ownerCruxUserId: this.ownerCruxUserId });
            sendChannelError('whatsapp', 'QR_TIMEOUT');
            this.options.onStatus?.('error', 'The QR code expired. Connect again for a new one.');
            this.resetAfterTerminalFailure();
          }
          return;
        }

        if (statusCode === DisconnectReason?.connectionReplaced) {
          // Another socket opened this same WhatsApp session — a second
          // process sharing the data dir (Electron app + dev server) or a
          // copied auth dir on another device. Retrying here starts a
          // kick-each-other loop that ends with WhatsApp invalidating the
          // session entirely (401 + auth wipe) — stand down and let the
          // other instance keep it.
          log.warn(`Session replaced by another instance (owner=${this.ownerCruxUserId}) - not reconnecting`);
          sendSSE('whatsapp_status', { status: 'replaced', ownerCruxUserId: this.ownerCruxUserId });
          sendChannelError('whatsapp', 'SESSION_REPLACED');
          this.options.onStatus?.('error', 'Another Crux (or WhatsApp Web session using this login) took over. Disconnect and connect again here to use it.');
          this.resetAfterTerminalFailure();
          return;
        }

        if (statusCode === DisconnectReason?.loggedOut) {
          log.info('Logged out from the phone. Clearing auth; connect again to scan a new QR.');
          sendSSE('whatsapp_status', { status: 'logged_out', ownerCruxUserId: this.ownerCruxUserId });
          sendChannelError('whatsapp', 'LOGGED_OUT');
          this.resetAfterTerminalFailure();
          this.clearAuthState();
          this.options.onLoggedOut?.();
          this.options.onStatus?.('error', 'WhatsApp unlinked Crux. Connect again to scan a new QR code.');
        } else if (FATAL_CLOSE_MESSAGES[statusCode] && (statusCode !== 405 || this.waVersionIsLatest)) {
          const message = FATAL_CLOSE_MESSAGES[statusCode];
          log.error(`WhatsApp refused the connection (${statusCode}) - not reconnecting`);
          sendSSE('whatsapp_status', { status: 'disconnected', ownerCruxUserId: this.ownerCruxUserId });
          sendChannelError('whatsapp', statusCode === 405 ? 'VERSION_REJECTED' : 'AUTH_FAILED', message);
          this.options.onStatus?.('error', message);
          this.resetAfterTerminalFailure();
        } else if (this.reconnectAttempts < this.maxReconnectAttempts) {
          // A retry runs the version lookup again, which replaces the stale baked-in version.
          if (statusCode === 405) log.warn('WhatsApp refused the baked-in WA Web version (405) because the version lookup failed - retrying');
          this.reconnectAttempts++;
          const delay = Math.min(RECONNECT_BASE_DELAY_MS * Math.pow(RECONNECT_BACKOFF_MULTIPLIER, this.reconnectAttempts), MAX_RECONNECT_DELAY_MS);
          log.info(`Reconnecting in ${Math.round(delay)}ms (attempt ${this.reconnectAttempts})`);
          sendSSE('whatsapp_status', { status: 'reconnecting', attempt: this.reconnectAttempts, ownerCruxUserId: this.ownerCruxUserId });
          sendChannelError('whatsapp', 'CONNECTION_LOST', undefined, true);
          this.scheduleReconnect(delay);
        } else {
          // Terminal failure — surface to the user, but ALSO reset our internal
          // state so the next /connect call can recover without a server restart.
          // Prior behavior: socket lingered, initializing=false but no path to
          // wipe and retry → testers saw "Generating QR code..." forever.
          log.error('Max reconnection attempts reached - resetting adapter so next connect can recover');
          sendSSE('whatsapp_status', { status: 'disconnected', ownerCruxUserId: this.ownerCruxUserId });
          sendChannelError('whatsapp', 'MAX_RECONNECT');
          this.options.onStatus?.('error', "Couldn't reach WhatsApp. Check your network, then connect again.");
          this.resetAfterTerminalFailure();
        }
      }

      if (connection === 'open') {
        this.connected = true;
        this.currentQR = null;
        this.reconnectAttempts = 0;
        this.initializing = false;
        this.placeholders.clear();
        log.debug(`Connected successfully (owner=${this.ownerCruxUserId})`);
        sendSSE('whatsapp_status', { status: 'connected', ownerCruxUserId: this.ownerCruxUserId });
        this.startLivenessProbe();
        this.learnOwnJids(this.socket?.user);
        this.options.onStatus?.('connected');
        this.drainFirstConnectResolvers(true);
      }
  }

  // THE GATE: only messages the owner typed into their own "Message yourself"
  // chat. Messages from anyone else, groups, status, and the owner's chats with
  // other people are dropped here, before any download or reply.
  async handleUpsert(upsert: any): Promise<void> {
      if (upsert.type !== 'notify') return;

      for (const msg of upsert.messages ?? []) {
        if (!msg?.key?.fromMe || !msg.key.id || this.sentIds.has(msg.key.id)) continue;
        const chat = bareJid(resolveSenderJid(msg.key));
        if (!this.selfJid || !(this.ownJids.has(chat) || this.ownJids.has(bareJid(msg.key.remoteJid)))) continue;
        // Sent before this connection (replayed from the offline queue): never act on it.
        // (Timestamps may be protobuf Longs; a missing/unreadable one fails closed.)
        const ts = Number(msg.messageTimestamp?.toNumber?.() ?? msg.messageTimestamp ?? 0);
        if (!(ts >= this.connectedAt - CONNECT_SKEW_GRACE_S)) continue;

        const channelUserId = this.selfJid;
        const displayName = msg.pushName || 'You';

        // Handle interactive list response (user selected from a list message)
        const listResponse = msg.message?.listResponseMessage?.singleSelectReply?.selectedRowId;
        if (listResponse) {
          if (this.onButtonPress) {
            this.onButtonPress(channelUserId, listResponse);
          }
          continue;
        }

        let text =
          msg.message?.conversation ||
          msg.message?.extendedTextMessage?.text ||
          '';
        // Crux's own message (sentIds covers them; this also holds past its 500-id cap).
        if (text.startsWith(CRUX_LABEL)) continue;

        const imageMsg = msg.message?.imageMessage;
        const docMsg = msg.message?.documentMessage;
        const audioMsg = msg.message?.audioMessage;
        const videoMsg = msg.message?.videoMessage;
        let fileAttachment: ChannelMessage['fileAttachment'] | undefined;

        if (imageMsg || docMsg || audioMsg || videoMsg) {
          try {
            const stream = await downloadMediaMessage(msg, 'buffer', {});
            const buffer = stream as Buffer;
            const mimetype = imageMsg?.mimetype || docMsg?.mimetype || audioMsg?.mimetype || videoMsg?.mimetype || 'application/octet-stream';
            const filename = docMsg?.fileName || `file-${Date.now()}.${mimeToExt(mimetype)}`;
            const caption = imageMsg?.caption || docMsg?.caption || videoMsg?.caption || '';

            text = caption || (audioMsg ? 'Sent a voice message' : videoMsg ? 'Sent a video' : `Sent a file: ${filename}`);
            fileAttachment = { buffer, mimetype, filename };

            log.debug(`Media received: ${filename} (${mimetype})`);
          } catch (err) {
            log.error('Failed to download media:', err);
            sendChannelError('whatsapp', 'MEDIA_DOWNLOAD_FAILED');
          }
        }

        if (!text.trim() && !fileAttachment) continue;
        this.lastOwnerMessageAt = Date.now();

        const pendingMenu = this.pendingMenus.get(channelUserId);
        if (pendingMenu && !fileAttachment && /^\d+$/.test(text.trim())) {
          const selectedIndex = parseInt(text.trim(), 10) - 1;
          if (selectedIndex >= 0 && selectedIndex < pendingMenu.length) {
            this.pendingMenus.delete(channelUserId);
            if (this.onButtonPress) {
              this.onButtonPress(channelUserId, pendingMenu[selectedIndex].id);
            }
            continue;
          }
        }
        // Any non-number message clears the pending menu
        if (pendingMenu) {
          this.pendingMenus.delete(channelUserId);
        }

        const channelMsg: ChannelMessage = {
          channelType: 'whatsapp',
          channelUserId,
          displayName,
          text: text.trim(),
          isCommand: text.trim().startsWith('/'),
          rawMessageId: msg.key.id || `${channelUserId}-${Date.now()}`,
          timestamp: (msg.messageTimestamp as number) * 1000 || Date.now(),
          fileAttachment,
          ownerCruxUserId: this.ownerCruxUserId,
        };

        log.debug(`Message received (len=${text.length})`);

        if (this.onMessage) {
          this.onMessage(channelMsg);
        }
      }
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    this.initializing = false;
    this.stopLivenessProbe();
    this.drainFirstConnectResolvers(false);

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.socket) {
      log.info('Shutting down...');
      try { this.socket.ev.removeAllListeners(); } catch {}
      this.socket.end(undefined);
      this.socket = null;
      this.connected = false;
    }
  }

  async logout(): Promise<void> {
    this.shuttingDown = true;
    this.initializing = false;
    this.stopLivenessProbe();
    this.drainFirstConnectResolvers(false);

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.socket) {
      log.info('Logging out...');
      try {
        await this.socket.logout();
      } catch (err) {
        log.warn('Logout call failed, forcing shutdown:', err);
      }
      try { this.socket.ev.removeAllListeners(); } catch {}
      this.socket.end(undefined);
      this.socket = null;
      this.connected = false;
      this.currentQR = null;
    }
    this.clearAuthState();
  }

  // Learn the linked account's own jids on 'open'. Own jid carries a device suffix
  // ('9191...:5@s.whatsapp.net'); the self chat uses the bare jid or the lid form.
  learnOwnJids(user?: { id?: string; lid?: string; name?: string } | null): void {
    const pn = bareJid(user?.id);
    if (!pn) return;
    this.selfJid = pn;
    this.ownJids = new Set([pn, bareJid(user?.lid)].filter(Boolean));
    this.options.onLinked?.(this.getPhone(), user?.name || this.getPhone());
  }

  private rememberSent(sent: any): void {
    const id = sent?.key?.id;
    if (!id) return;
    this.sentIds.add(id);
    if (this.sentIds.size > 500) this.sentIds.delete(this.sentIds.values().next().value!);
  }

  private scheduleReconnect(delay: number): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
    }
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.initialize().catch((err) => {
        log.error('Reconnect failed:', err);
      });
    }, delay);
  }

  private clearAuthState(): void {
    this.placeholders.clear();
    try {
      if (fs.existsSync(this.authDir)) {
        fs.rmSync(this.authDir, { recursive: true, force: true });
        log.info(`Auth state cleared for owner=${this.ownerCruxUserId}`);
      }
    } catch (err) {
      log.error('Failed to clear auth state:', err);
    }
  }

  // Wipes in-memory socket + counters after a terminal failure so the next
  // /connect call can `initialize()` against a fresh state. We deliberately
  // do NOT clear the on-disk auth dir here — Baileys can often recover from
  // 401/515 cascades by reconnecting with the same creds, and clearing would
  // force every tester to re-scan their QR after every transient failure.
  private resetAfterTerminalFailure(): void {
    if (this.socket) {
      try { this.socket.ev.removeAllListeners(); } catch {}
      try { this.socket.end(undefined); } catch {}
    }
    this.socket = null;
    this.connected = false;
    this.currentQR = null;
    this.reconnectAttempts = 0;
    this.initializing = false;
    this.stopLivenessProbe();
    this.drainFirstConnectResolvers(false);
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  // Sends and records the id, so the echo into the self chat is ignored.
  private async send(userId: string, content: any): Promise<any> {
    // Every payload, edits included: an undefined linkPreview makes Baileys fetch the URL in the text.
    const sent = await this.socket.sendMessage(userId, { ...content, linkPreview: NO_LINK_PREVIEW });
    this.rememberSent(sent);
    this.bumpActivity();
    return sent;
  }

  // Detaches the chat's placeholder so no later status line can edit over what comes next.
  private async takePlaceholder(userId: string): Promise<Placeholder | null> {
    const pending = this.placeholders.get(userId);
    this.placeholders.delete(userId);
    return (await pending) ?? null;
  }

  // Editable, and from this turn: not past WhatsApp's edit window or older than the owner's latest message.
  private usable(placeholder: Placeholder | null): placeholder is Placeholder {
    return !!placeholder && Date.now() - placeholder.sentAt < PLACEHOLDER_EDIT_WINDOW_MS && placeholder.sentAt >= this.lastOwnerMessageAt;
  }

  private async deletePlaceholder(userId: string, placeholder: Placeholder | null): Promise<void> {
    if (placeholder) await this.send(userId, { delete: placeholder.key }).catch((err) => log.warn('Could not delete the placeholder:', err?.message));
  }

  async sendTextMessage(userId: string, text: string): Promise<void> {
    if (!this.socket) throw new Error('WhatsApp not connected');
    try {
      if (STATUS_TEXT.test(text)) {
        // Chained, so a status line and the reply after it act on the placeholder in order.
        const next = (this.placeholders.get(userId) ?? Promise.resolve(null)).then(async (placeholder) => {
          if (this.usable(placeholder)) {
            await this.send(userId, { text: labelled(text), edit: placeholder.key }).catch(() => {}); // keeps the older status
            return placeholder;
          }
          // A stale one is deleted, not left behind, so it never shows a status that stopped updating.
          const sent = await this.send(userId, { text: labelled(text) });
          await this.deletePlaceholder(userId, placeholder);
          return sent?.key ? { key: sent.key, sentAt: Date.now() } : null;
        });
        this.placeholders.set(userId, next.catch(() => null));
        await next;
        return;
      }
      const placeholder = await this.takePlaceholder(userId);
      if (this.usable(placeholder)) {
        try {
          await this.send(userId, { text: labelled(text), edit: placeholder.key });
          return;
        } catch (err) {
          log.warn('Could not edit the placeholder into the reply, sending it as a new message:', (err as Error)?.message);
        }
      }
      await this.send(userId, { text: labelled(text) });
      await this.deletePlaceholder(userId, placeholder);
    } catch (err) {
      sendChannelError('whatsapp', 'SEND_FAILED');
      throw err;
    }
  }

  async sendTypingIndicator(userId: string): Promise<void> {
    if (!this.socket) return;
    try {
      await this.socket.sendPresenceUpdate('composing', userId);
      this.bumpActivity();
    } catch {
      // Non-critical — ignore
    }
  }

  async sendMenu(
    userId: string,
    title: string,
    body: string,
    _buttonText: string,
    items: MenuItem[],
  ): Promise<void> {
    if (!this.socket) throw new Error('WhatsApp not connected');

    // Store menu for numbered reply detection
    this.pendingMenus.set(userId, items);

    // WhatsApp doesn't support interactive list messages reliably —
    // send a numbered text menu instead
    const lines = [`*${title}*`, '', body, ''];
    items.forEach((item, i) => {
      const desc = item.description ? ` - _${item.description}_` : '';
      lines.push(`*${i + 1}.* ${item.title}${desc}`);
    });
    lines.push('', '_Reply with a number to select._');

    try {
      const placeholder = await this.takePlaceholder(userId);
      await this.send(userId, { text: labelled(lines.join('\n')) });
      await this.deletePlaceholder(userId, placeholder);
    } catch (err) {
      sendChannelError('whatsapp', 'SEND_FAILED');
      throw err;
    }
  }

  async sendFile(
    userId: string,
    buffer: Buffer,
    mimetype: string,
    filename: string,
    caption?: string,
  ): Promise<void> {
    if (!this.socket) throw new Error('WhatsApp not connected');

    try {
      const placeholder = await this.takePlaceholder(userId);
      const media = mimetype.startsWith('image/') ? { image: buffer } : { document: buffer };
      await this.send(userId, { ...media, mimetype, fileName: filename, caption: labelled(caption) });
      await this.deletePlaceholder(userId, placeholder);
    } catch (err) {
      sendChannelError('whatsapp', 'SEND_FAILED');
      throw err;
    }
  }

  // ── Liveness Probe ──
  // Runs only between 'open' and 'close'. probeLiveness decides per tick
  // whether to coax the socket (presence ping) or escalate to forceReconnect.

  private bumpActivity(): void {
    this.lastSocketActivityAt = Date.now();
  }

  private startLivenessProbe(): void {
    this.stopLivenessProbe();
    this.bumpActivity();
    this.livenessProbeFailures = 0;
    this.livenessTimer = setInterval(() => {
      this.probeLiveness().catch((err) => {
        log.warn(`Liveness probe threw: ${(err as Error)?.message}`);
      });
    }, LIVENESS_PROBE_INTERVAL_MS);
  }

  private stopLivenessProbe(): void {
    if (this.livenessTimer) {
      clearInterval(this.livenessTimer);
      this.livenessTimer = null;
    }
    this.livenessProbeFailures = 0;
  }

  private async probeLiveness(): Promise<void> {
    const socketRef = this.socket;
    if (!socketRef || !this.connected) {
      this.stopLivenessProbe();
      return;
    }

    const sinceActivity = Date.now() - this.lastSocketActivityAt;
    if (sinceActivity > LIVENESS_STALE_THRESHOLD_MS) {
      log.warn(`Liveness: ${sinceActivity}ms since last socket activity - forcing reconnect`);
      this.forceReconnect('liveness threshold exceeded');
      return;
    }

    try {
      // Race against a hard timeout — Baileys' send queue can hang silently
      // on a half-open socket instead of rejecting.
      await Promise.race([
        socketRef.sendPresenceUpdate('available'),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('probe timeout')), LIVENESS_PROBE_TIMEOUT_MS),
        ),
      ]);
      this.livenessProbeFailures = 0;
      this.bumpActivity();
    } catch (err) {
      this.livenessProbeFailures++;
      log.warn(`Liveness probe failed (${this.livenessProbeFailures}/${LIVENESS_MAX_PROBE_FAILURES}): ${(err as Error)?.message}`);
      if (this.livenessProbeFailures >= LIVENESS_MAX_PROBE_FAILURES) {
        this.forceReconnect('liveness probe failed repeatedly');
      }
    }
  }

  // socket.end() triggers connection.update with 'close' → the existing
  // close-branch increments reconnectAttempts and schedules a fresh
  // initialize(). No second reconnect path — we ride the existing one.
  private forceReconnect(reason: string): void {
    log.warn(`forceReconnect: ${reason} (owner=${this.ownerCruxUserId})`);
    this.stopLivenessProbe();
    if (this.socket) {
      try {
        this.socket.end(new Error(reason));
      } catch (err) {
        log.warn(`forceReconnect: socket.end threw: ${(err as Error)?.message}`);
      }
    }
  }

  private drainFirstConnectResolvers(ok: boolean): void {
    const resolvers = this.firstConnectResolvers.splice(0);
    for (const fn of resolvers) {
      try { fn(ok); } catch { /* resolver shouldn't throw */ }
    }
  }
}
