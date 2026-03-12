// channels/whatsapp/whatsappService.ts
// WhatsApp adapter using Baileys (WhiskeySockets/Baileys)

import qrcode from 'qrcode';
import { WHATSAPP_AUTH_DIR } from '../../config.js';
import { sendSSE } from '../../services/sse.js';
import type { ChannelAdapter, ChannelMessage, ChannelType, MenuItem } from '../types.js';

// Baileys is a CJS library; dynamic import for ESM compat
let makeWASocket: any;
let useMultiFileAuthState: any;
let DisconnectReason: any;
let fetchLatestBaileysVersion: any;

const loadBaileys = async () => {
  const baileys = await import('baileys');
  makeWASocket = baileys.makeWASocket;
  useMultiFileAuthState = baileys.useMultiFileAuthState;
  DisconnectReason = baileys.DisconnectReason;
  fetchLatestBaileysVersion = baileys.fetchLatestBaileysVersion;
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

    await loadBaileys();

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
        console.log('[WHATSAPP] QR code generated (scan with WhatsApp)');
        // Print QR to terminal
        qrcode.toString(qr, { type: 'terminal', small: true }, (_err: any, str: string) => {
          if (str) console.log(str);
        });
        sendSSE('whatsapp_qr', { qr });
      }

      if (connection === 'close') {
        this.connected = false;
        this.currentQR = null;

        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const reason = lastDisconnect?.error?.output?.payload?.error;

        console.log(`[WHATSAPP] Connection closed: ${reason || statusCode || 'unknown'}`);

        if (statusCode === DisconnectReason?.loggedOut) {
          // Auth invalidated — clear saved auth and stop
          console.log('[WHATSAPP] Logged out. Clear auth and re-scan QR.');
          sendSSE('whatsapp_status', { status: 'logged_out' });
          // Don't auto-reconnect — user needs to re-scan
        } else if (this.reconnectAttempts < this.maxReconnectAttempts) {
          // Reconnect with exponential backoff
          this.reconnectAttempts++;
          const delay = Math.min(1000 * Math.pow(1.5, this.reconnectAttempts), 30000);
          console.log(`[WHATSAPP] Reconnecting in ${Math.round(delay)}ms (attempt ${this.reconnectAttempts})`);
          sendSSE('whatsapp_status', { status: 'reconnecting', attempt: this.reconnectAttempts });
          setTimeout(() => this.initialize(), delay);
        } else {
          console.error('[WHATSAPP] Max reconnection attempts reached');
          sendSSE('whatsapp_status', { status: 'disconnected' });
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
    this.socket.ev.on('messages.upsert', (upsert: any) => {
      if (upsert.type !== 'notify') return;

      for (const msg of upsert.messages) {
        // Skip messages from self
        if (msg.key.fromMe) continue;

        // Skip status broadcasts
        if (msg.key.remoteJid === 'status@broadcast') continue;

        // Skip group messages (only handle DMs)
        if (msg.key.remoteJid?.endsWith('@g.us')) continue;

        // Extract text
        const text =
          msg.message?.conversation ||
          msg.message?.extendedTextMessage?.text ||
          '';

        if (!text.trim()) continue;

        const channelUserId = msg.key.remoteJid!;
        const displayName =
          msg.pushName || channelUserId.split('@')[0];

        const channelMsg: ChannelMessage = {
          channelType: 'whatsapp',
          channelUserId,
          displayName,
          text: text.trim(),
          isCommand: text.trim().startsWith('/'),
          rawMessageId: msg.key.id || `${channelUserId}-${Date.now()}`,
          timestamp: (msg.messageTimestamp as number) * 1000 || Date.now(),
        };

        console.log(`[WHATSAPP] Message from ${displayName}: ${text.substring(0, 50)}...`);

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

  async sendTextMessage(userId: string, text: string): Promise<void> {
    if (!this.socket) throw new Error('WhatsApp not connected');
    await this.socket.sendMessage(userId, { text });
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

    await this.socket.sendMessage(userId, listMessage);
  }
}
