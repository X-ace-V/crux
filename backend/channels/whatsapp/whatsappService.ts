// channels/whatsapp/whatsappService.ts
// WhatsApp adapter using Baileys (WhiskeySockets/Baileys)

import fs from 'fs';
import path from 'path';
import { CRUX_DATA_DIR } from '../../config.js';

// WhatsApp auth at Crux root (device-level, not per-user)
const WHATSAPP_AUTH_DIR = path.join(CRUX_DATA_DIR, 'whatsapp-auth');
import { sendSSE } from '../../services/sse.js';
import { sendChannelError } from '../errors/channelErrors.js';
import type { ChannelAdapter, ChannelMessage, ChannelType, MenuItem } from '../types.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('WHATSAPP');

// Baileys is a CJS library; dynamic import for ESM compat
let makeWASocket: any;
let useMultiFileAuthState: any;
let DisconnectReason: any;
let fetchLatestBaileysVersion: any;
let downloadMediaMessage: any;

const loadBaileys = async () => {
  const baileys = await import('baileys');
  makeWASocket = baileys.makeWASocket;
  useMultiFileAuthState = baileys.useMultiFileAuthState;
  DisconnectReason = baileys.DisconnectReason;
  fetchLatestBaileysVersion = baileys.fetchLatestBaileysVersion;
  downloadMediaMessage = baileys.downloadMediaMessage;
};

/**
 * Map common MIME types to file extensions
 */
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

  onMessage: ((msg: ChannelMessage) => void) | null = null;
  onButtonPress: ((userId: string, buttonId: string) => void) | null = null;

  private socket: any = null;
  private connected = false;
  private currentQR: string | null = null;
  private reconnectAttempts = 0;
  private maxReconnectAttempts = 10;
  private shuttingDown = false;
  private initializing = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  // In-memory menu state for numbered reply detection (no DB hit)
  private pendingMenus = new Map<string, MenuItem[]>();

  isConnected(): boolean {
    return this.connected;
  }

  getQR(): string | null {
    return this.currentQR;
  }

  async initialize(): Promise<void> {
    if (this.initializing) {
      log.warn('Already initializing — skipping duplicate call');
      return;
    }
    this.initializing = true;
    this.shuttingDown = false;

    // Clean up any existing socket before creating a new one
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
      log.error('Failed to load Baileys:', err);
      sendChannelError('whatsapp', 'INIT_FAILED');
      throw err;
    }

    const { state: authState, saveCreds } = await useMultiFileAuthState(WHATSAPP_AUTH_DIR);
    const { version } = await fetchLatestBaileysVersion();

    this.socket = makeWASocket({
      version,
      auth: authState,
      browser: ['Crux AI', 'Chrome', '10.0'],
      // Suppress Baileys verbose logging
      logger: {
        level: 'silent',
        info: () => {},
        debug: () => {},
        warn: (...args: any[]) => log.warn('Baileys:', ...args),
        error: (...args: any[]) => log.error('Baileys:', ...args),
        trace: () => {},
        child: () => ({
          level: 'silent',
          info: () => {},
          debug: () => {},
          warn: (...args: any[]) => log.warn('Baileys:', ...args),
          error: (...args: any[]) => log.error('Baileys:', ...args),
          trace: () => {},
          child: () => ({}),
        }),
      },
    });

    // Capture socket reference for closure — if initialize() is called again,
    // this closure should not trigger reconnects for the replaced socket
    const currentSocket = this.socket;

    // Connection updates
    this.socket.ev.on('connection.update', (update: any) => {
      // Ignore events from a replaced socket
      if (this.socket !== currentSocket) return;

      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        this.currentQR = qr;
        log.info('QR code generated — scan via the app');
        sendSSE('whatsapp_qr', { qr });
      }

      if (connection === 'close') {
        this.connected = false;
        this.currentQR = null;
        this.initializing = false;

        // Don't reconnect if shutdown was intentional
        if (this.shuttingDown) return;

        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const reason = lastDisconnect?.error?.output?.payload?.error;

        log.info(`Connection closed: ${reason || statusCode || 'unknown'}`);

        if (statusCode === DisconnectReason?.loggedOut) {
          log.info('Logged out. Clearing auth and generating fresh QR...');
          sendSSE('whatsapp_status', { status: 'logged_out' });
          sendChannelError('whatsapp', 'LOGGED_OUT');
          this.socket = null;
          this.clearAuthState();
          this.reconnectAttempts = 0;
          this.scheduleReconnect(1500);
        } else if (this.reconnectAttempts < this.maxReconnectAttempts) {
          this.reconnectAttempts++;
          const delay = Math.min(1000 * Math.pow(1.5, this.reconnectAttempts), 30000);
          log.info(`Reconnecting in ${Math.round(delay)}ms (attempt ${this.reconnectAttempts})`);
          sendSSE('whatsapp_status', { status: 'reconnecting', attempt: this.reconnectAttempts });
          sendChannelError('whatsapp', 'CONNECTION_LOST', undefined, true);
          this.scheduleReconnect(delay);
        } else {
          log.error('Max reconnection attempts reached');
          sendSSE('whatsapp_status', { status: 'disconnected' });
          sendChannelError('whatsapp', 'MAX_RECONNECT');
        }
      }

      if (connection === 'open') {
        this.connected = true;
        this.currentQR = null;
        this.reconnectAttempts = 0;
        this.initializing = false;
        log.info('Connected successfully');
        sendSSE('whatsapp_status', { status: 'connected' });
      }
    });

    // Save credentials on update
    this.socket.ev.on('creds.update', saveCreds);

    // Incoming messages
    this.socket.ev.on('messages.upsert', async (upsert: any) => {
      if (upsert.type !== 'notify') return;

      for (const msg of upsert.messages) {
        // Skip messages from self
        if (msg.key.fromMe) continue;

        // Skip status broadcasts
        if (msg.key.remoteJid === 'status@broadcast') continue;

        // Skip group messages (only handle DMs)
        if (msg.key.remoteJid?.endsWith('@g.us')) continue;

        const channelUserId = msg.key.remoteJid!;
        const displayName =
          msg.pushName || channelUserId.split('@')[0];

        // Handle interactive list response (user selected from a list message)
        const listResponse = msg.message?.listResponseMessage?.singleSelectReply?.selectedRowId;
        if (listResponse) {
          if (this.onButtonPress) {
            this.onButtonPress(channelUserId, listResponse);
          }
          continue;
        }

        // Extract text
        let text =
          msg.message?.conversation ||
          msg.message?.extendedTextMessage?.text ||
          '';

        // Check for media messages (images, documents, audio, video)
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

            log.debug(`Media received from ${displayName}: ${filename} (${mimetype})`);
          } catch (err) {
            log.error(`Failed to download media from ${displayName}:`, err);
            sendChannelError('whatsapp', 'MEDIA_DOWNLOAD_FAILED');
          }
        }

        if (!text.trim() && !fileAttachment) continue;

        // Check for numbered reply to a pending menu
        const pendingMenu = this.pendingMenus.get(channelUserId);
        if (pendingMenu && !fileAttachment && /^\d+$/.test(text.trim())) {
          const idx = parseInt(text.trim(), 10) - 1;
          if (idx >= 0 && idx < pendingMenu.length) {
            this.pendingMenus.delete(channelUserId);
            if (this.onButtonPress) {
              this.onButtonPress(channelUserId, pendingMenu[idx].id);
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
        };

        log.debug(`Message from ${displayName}: ${text.substring(0, 50)}${text.length > 50 ? '...' : ''}`);

        if (this.onMessage) {
          this.onMessage(channelMsg);
        }
      }
    });
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    this.initializing = false;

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
    try {
      if (fs.existsSync(WHATSAPP_AUTH_DIR)) {
        fs.rmSync(WHATSAPP_AUTH_DIR, { recursive: true, force: true });
        log.info('Auth state cleared');
      }
    } catch (err) {
      log.error('Failed to clear auth state:', err);
    }
  }

  async sendTextMessage(userId: string, text: string): Promise<void> {
    if (!this.socket) throw new Error('WhatsApp not connected');
    try {
      await this.socket.sendMessage(userId, { text });
    } catch (err) {
      sendChannelError('whatsapp', 'SEND_FAILED');
      throw err;
    }
  }

  async sendTypingIndicator(userId: string): Promise<void> {
    if (!this.socket) return;
    try {
      await this.socket.sendPresenceUpdate('composing', userId);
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
      const desc = item.description ? ` — _${item.description}_` : '';
      lines.push(`*${i + 1}.* ${item.title}${desc}`);
    });
    lines.push('', '_Reply with a number to select._');

    try {
      await this.socket.sendMessage(userId, { text: lines.join('\n') });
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
      if (mimetype.startsWith('image/')) {
        await this.socket.sendMessage(userId, {
          image: buffer,
          mimetype,
          caption,
          fileName: filename,
        });
      } else {
        await this.socket.sendMessage(userId, {
          document: buffer,
          mimetype,
          fileName: filename,
          caption,
        });
      }
    } catch (err) {
      sendChannelError('whatsapp', 'SEND_FAILED');
      throw err;
    }
  }
}
