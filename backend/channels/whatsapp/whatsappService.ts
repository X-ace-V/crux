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

  isConnected(): boolean {
    return this.connected;
  }

  getQR(): string | null {
    return this.currentQR;
  }

  async initialize(): Promise<void> {
    console.log('[WHATSAPP] Initializing...');

    try {
      await loadBaileys();
    } catch (err) {
      console.error('[WHATSAPP] Failed to load Baileys:', err);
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
        warn: (...args: any[]) => console.warn('[WHATSAPP]', ...args),
        error: (...args: any[]) => console.error('[WHATSAPP]', ...args),
        trace: () => {},
        child: () => ({
          level: 'silent',
          info: () => {},
          debug: () => {},
          warn: (...args: any[]) => console.warn('[WHATSAPP]', ...args),
          error: (...args: any[]) => console.error('[WHATSAPP]', ...args),
          trace: () => {},
          child: () => ({}),
        }),
      },
    });

    // Connection updates
    this.socket.ev.on('connection.update', (update: any) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        this.currentQR = qr;
        console.log('[WHATSAPP] QR code generated — scan via the app');
        sendSSE('whatsapp_qr', { qr });
      }

      if (connection === 'close') {
        this.connected = false;
        this.currentQR = null;

        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const reason = lastDisconnect?.error?.output?.payload?.error;

        console.log(`[WHATSAPP] Connection closed: ${reason || statusCode || 'unknown'}`);

        if (statusCode === DisconnectReason?.loggedOut) {
          // Auth invalidated — clear saved auth and re-initialize for fresh QR
          console.log('[WHATSAPP] Logged out. Clearing auth and generating fresh QR...');
          sendSSE('whatsapp_status', { status: 'logged_out' });
          sendChannelError('whatsapp', 'LOGGED_OUT');
          this.socket = null;
          this.clearAuthState();
          this.reconnectAttempts = 0;
          setTimeout(() => this.initialize(), 1500);
        } else if (this.reconnectAttempts < this.maxReconnectAttempts) {
          // Reconnect with exponential backoff
          this.reconnectAttempts++;
          const delay = Math.min(1000 * Math.pow(1.5, this.reconnectAttempts), 30000);
          console.log(`[WHATSAPP] Reconnecting in ${Math.round(delay)}ms (attempt ${this.reconnectAttempts})`);
          sendSSE('whatsapp_status', { status: 'reconnecting', attempt: this.reconnectAttempts });
          sendChannelError('whatsapp', 'CONNECTION_LOST', undefined, true);
          setTimeout(() => this.initialize(), delay);
        } else {
          console.error('[WHATSAPP] Max reconnection attempts reached');
          sendSSE('whatsapp_status', { status: 'disconnected' });
          sendChannelError('whatsapp', 'MAX_RECONNECT');
        }
      }

      if (connection === 'open') {
        this.connected = true;
        this.currentQR = null;
        this.reconnectAttempts = 0;
        console.log('[WHATSAPP] Connected successfully');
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

        // Extract text
        let text =
          msg.message?.conversation ||
          msg.message?.extendedTextMessage?.text ||
          '';

        // Check for media messages (images and documents)
        const imageMsg = msg.message?.imageMessage;
        const docMsg = msg.message?.documentMessage;
        let fileAttachment: ChannelMessage['fileAttachment'] | undefined;

        if (imageMsg || docMsg) {
          try {
            const stream = await downloadMediaMessage(msg, 'buffer', {});
            const buffer = stream as Buffer;
            const mimetype = imageMsg?.mimetype || docMsg?.mimetype || 'application/octet-stream';
            const filename = docMsg?.fileName || `file-${Date.now()}.${mimeToExt(mimetype)}`;
            const caption = imageMsg?.caption || docMsg?.caption || '';

            text = caption || `Sent a file: ${filename}`;
            fileAttachment = { buffer, mimetype, filename };

            console.log(`[WHATSAPP] Media received from ${displayName}: ${filename} (${mimetype})`);
          } catch (err) {
            console.error(`[WHATSAPP] Failed to download media from ${displayName}:`, err);
            sendChannelError('whatsapp', 'MEDIA_DOWNLOAD_FAILED');
          }
        }

        if (!text.trim() && !fileAttachment) continue;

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

        console.log(`[WHATSAPP] Message from ${displayName}: ${text.substring(0, 50)}${text.length > 50 ? '...' : ''}`);

        if (this.onMessage) {
          this.onMessage(channelMsg);
        }
      }
    });
  }

  async shutdown(): Promise<void> {
    if (this.socket) {
      console.log('[WHATSAPP] Shutting down...');
      this.socket.end(undefined);
      this.socket = null;
      this.connected = false;
    }
  }

  async logout(): Promise<void> {
    if (this.socket) {
      console.log('[WHATSAPP] Logging out...');
      try {
        await this.socket.logout();
      } catch (err) {
        console.warn('[WHATSAPP] Logout call failed, forcing shutdown:', err);
      }
      this.socket.end(undefined);
      this.socket = null;
      this.connected = false;
      this.currentQR = null;
    }
    this.clearAuthState();
  }

  private clearAuthState(): void {
    try {
      if (fs.existsSync(WHATSAPP_AUTH_DIR)) {
        fs.rmSync(WHATSAPP_AUTH_DIR, { recursive: true, force: true });
        console.log('[WHATSAPP] Auth state cleared');
      }
    } catch (err) {
      console.error('[WHATSAPP] Failed to clear auth state:', err);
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
    buttonText: string,
    items: MenuItem[],
  ): Promise<void> {
    if (!this.socket) throw new Error('WhatsApp not connected');

    // WhatsApp interactive list message
    const listMessage = {
      text: `*${title}*\n\n${body}`,
      footer: `Tap "${buttonText}" to see options`,
      title,
      buttonText,
      sections: [
        {
          title,
          rows: items.map((item) => ({
            title: item.title,
            rowId: item.id,
            description: item.description || '',
          })),
        },
      ],
    };

    try {
      await this.socket.sendMessage(userId, listMessage);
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
