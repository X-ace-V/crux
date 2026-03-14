// channels/telegram/telegramService.ts
// Telegram adapter using GramJS (MTProto user client with QR code login)

import { TelegramClient, Api } from 'telegram';
import { StringSession } from 'telegram/sessions/index.js';
import { NewMessage, type NewMessageEvent } from 'telegram/events/index.js';
import { CustomFile } from 'telegram/client/uploads.js';
import bigInt, { type BigInteger } from 'big-integer';
import fs from 'fs';
import type { ChannelAdapter, ChannelMessage, ChannelType, MenuItem } from '../types.js';
import { CRUX_AVATAR_PATH } from '../../config.js';
import { sendSSE } from '../../services/sse.js';
import {
  loadTelegramConfig,
  saveTelegramConfig,
  type TelegramConfig,
} from './telegramConfig.js';

const CRUX_GROUP_TITLE = 'Crux AI';

/**
 * Per-chat send queue to respect Telegram's rate limits.
 */
interface SendQueueEntry {
  fn: () => Promise<void>;
  resolve: () => void;
  reject: (err: unknown) => void;
}

export class TelegramService implements ChannelAdapter {
  channelType: ChannelType = 'telegram';

  onMessage: ((msg: ChannelMessage) => void) | null = null;
  onButtonPress: ((userId: string, buttonId: string) => void) | null = null;

  private client: TelegramClient | null = null;
  private connected = false;
  private currentQR: string | null = null;
  private cruxGroupId: BigInteger | null = null;
  private cruxGroupAccessHash: BigInteger | null = null;

  private apiId: number;
  private apiHash: string;

  /** Per-chat send queues keyed by chatId */
  private sendQueues = new Map<string, SendQueueEntry[]>();
  private sendQueueActive = new Map<string, boolean>();

  /** Track message IDs we sent programmatically (AI responses) so we skip them in the handler */
  private sentMessageIds = new Set<number>();

  constructor() {
    const apiId = parseInt(process.env.TELEGRAM_API_ID || '', 10);
    const apiHash = process.env.TELEGRAM_API_HASH || '';
    if (!apiId || !apiHash) {
      throw new Error(
        'TELEGRAM_API_ID and TELEGRAM_API_HASH are required. Get them from https://my.telegram.org/apps',
      );
    }
    this.apiId = apiId;
    this.apiHash = apiHash;
  }

  isConnected(): boolean {
    return this.connected;
  }

  getQR(): string | null {
    return this.currentQR;
  }

  /**
   * Initialize from a saved session string (auto-start on server boot).
   */
  async initialize(): Promise<void> {
    const config = loadTelegramConfig();
    if (!config.sessionString) {
      console.log('[TELEGRAM] No saved session — waiting for QR login');
      return;
    }

    console.log('[TELEGRAM] Restoring session from saved config...');
    const session = new StringSession(config.sessionString);
    this.client = new TelegramClient(session, this.apiId, this.apiHash, {
      connectionRetries: 5,
    });

    await this.client.connect();

    if (config.cruxGroupId) {
      this.cruxGroupId = bigInt(config.cruxGroupId);
    }
    if (config.cruxGroupAccessHash) {
      this.cruxGroupAccessHash = bigInt(config.cruxGroupAccessHash);
    }

    this.setupMessageHandler();
    this.connected = true;
    console.log('[TELEGRAM] Reconnected from saved session');
    sendSSE('telegram_status', { status: 'connected' });
  }

  /**
   * Start QR code login flow. Called from the connect endpoint.
   * Uses manual token export + auth check loop instead of signInUserWithQrCode
   * (which has known issues with not resolving after scan).
   */
  async startQRLogin(): Promise<void> {
    console.log('[TELEGRAM] Starting QR login flow...');

    const session = new StringSession('');
    this.client = new TelegramClient(session, this.apiId, this.apiHash, {
      connectionRetries: 5,
    });

    await this.client.connect();

    // Manual QR login loop: export token, display QR, poll for acceptance
    const MAX_ATTEMPTS = 30; // ~5 minutes total (30 * 10s)
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      try {
        const result = await this.client.invoke(
          new Api.auth.ExportLoginToken({
            apiId: this.apiId,
            apiHash: this.apiHash,
            exceptIds: [],
          }),
        );

        if (result instanceof Api.auth.LoginTokenSuccess) {
          // Auth complete!
          const auth = result.authorization;
          if (auth instanceof Api.auth.Authorization) {
            await this.completeAuth(auth.user as Api.User);
            return;
          }
        }

        if (result instanceof Api.auth.LoginTokenMigrateTo) {
          // Need to reconnect to a different DC
          await this.client._switchDC(result.dcId);
          const migrated = await this.client.invoke(
            new Api.auth.ImportLoginToken({ token: result.token }),
          );
          if (migrated instanceof Api.auth.LoginTokenSuccess) {
            const auth = migrated.authorization;
            if (auth instanceof Api.auth.Authorization) {
              await this.completeAuth(auth.user as Api.User);
              return;
            }
          }
          continue;
        }

        if (result instanceof Api.auth.LoginToken) {
          // Got a token — display as QR code
          const tokenB64 = Buffer.from(result.token)
            .toString('base64')
            .replace(/\+/g, '-')
            .replace(/\//g, '_')
            .replace(/=+$/, '');
          const qrUrl = `tg://login?token=${tokenB64}`;
          this.currentQR = qrUrl;
          console.log('[TELEGRAM] New QR token generated');
          sendSSE('telegram_qr', {
            qr: qrUrl,
            expiresAt: result.expires * 1000,
          });

          // Wait until token expires (polling every 2s to check for acceptance)
          const expiresIn = Math.max((result.expires * 1000) - Date.now(), 5000);
          const pollInterval = 2000;
          const polls = Math.ceil(expiresIn / pollInterval);

          for (let p = 0; p < polls; p++) {
            await new Promise((r) => setTimeout(r, pollInterval));

            // Check if authorized by re-exporting token
            try {
              const check = await this.client.invoke(
                new Api.auth.ExportLoginToken({
                  apiId: this.apiId,
                  apiHash: this.apiHash,
                  exceptIds: [],
                }),
              );

              if (check instanceof Api.auth.LoginTokenSuccess) {
                const auth = check.authorization;
                if (auth instanceof Api.auth.Authorization) {
                  await this.completeAuth(auth.user as Api.User);
                  return;
                }
              }

              if (check instanceof Api.auth.LoginTokenMigrateTo) {
                await this.client._switchDC(check.dcId);
                const migrated = await this.client.invoke(
                  new Api.auth.ImportLoginToken({ token: check.token }),
                );
                if (migrated instanceof Api.auth.LoginTokenSuccess) {
                  const auth = migrated.authorization;
                  if (auth instanceof Api.auth.Authorization) {
                    await this.completeAuth(auth.user as Api.User);
                    return;
                  }
                }
              }
            } catch (pollErr: any) {
              // SESSION_PASSWORD_NEEDED means 2FA
              if (pollErr?.message?.includes('SESSION_PASSWORD_NEEDED')) {
                this.currentQR = null;
                sendSSE('telegram_status', {
                  status: 'error',
                  error: 'Two-factor authentication is enabled. Please disable 2FA or use a different account.',
                });
                return;
              }
              // Other errors during poll — continue
            }
          }
        }
      } catch (err: any) {
        if (err?.message?.includes('SESSION_PASSWORD_NEEDED')) {
          this.currentQR = null;
          sendSSE('telegram_status', {
            status: 'error',
            error: 'Two-factor authentication is enabled. Please disable 2FA or use a different account.',
          });
          return;
        }
        console.error('[TELEGRAM] QR login attempt error:', err?.message);
      }
    }

    // Timed out
    this.currentQR = null;
    sendSSE('telegram_status', {
      status: 'error',
      error: 'QR login timed out. Please try again.',
    });
  }

  /**
   * Complete the auth flow after QR scan is accepted.
   */
  private async completeAuth(user: Api.User): Promise<void> {
    this.currentQR = null;
    this.connected = true;

    const displayName = [user.firstName, user.lastName]
      .filter(Boolean)
      .join(' ');

    console.log(`[TELEGRAM] Authenticated as ${displayName}`);

    // Find or create the Crux AI group
    await this.ensureCruxGroup();

    // Save session
    const sessionString = (this.client!.session as StringSession).save();
    const config: TelegramConfig = {
      sessionString,
      cruxGroupId: this.cruxGroupId?.toString() || '',
      cruxGroupAccessHash: this.cruxGroupAccessHash?.toString() || '',
      userId: user.id?.toString() || '',
      displayName,
    };
    saveTelegramConfig(config);

    // Set up message handler
    this.setupMessageHandler();

    sendSSE('telegram_status', { status: 'connected' });
    console.log('[TELEGRAM] QR login complete, session saved');
  }

  /**
   * Find or create the "Crux AI" supergroup.
   */
  private async ensureCruxGroup(): Promise<void> {
    if (!this.client) return;

    // Search existing dialogs for a group named "Crux AI"
    const dialogs = await this.client.getDialogs({ limit: 100 });
    for (const dialog of dialogs) {
      if (
        dialog.title === CRUX_GROUP_TITLE &&
        dialog.isGroup
      ) {
        const entity = dialog.entity;
        if (entity && 'id' in entity) {
          this.cruxGroupId = entity.id;
          this.cruxGroupAccessHash =
            'accessHash' in entity && (entity as any).accessHash
              ? (entity as any).accessHash
              : bigInt(0);
          console.log(`[TELEGRAM] Found existing Crux AI group: ${this.cruxGroupId}`);
          return;
        }
      }
    }

    // Create a new supergroup
    console.log('[TELEGRAM] Creating Crux AI group...');
    const result = await this.client.invoke(
      new Api.channels.CreateChannel({
        title: CRUX_GROUP_TITLE,
        about: 'Chat with Crux AI assistant',
        megagroup: true,
      }),
    );

    const updates = result as Api.Updates;
    if (updates.chats && updates.chats.length > 0) {
      const chat = updates.chats[0] as Api.Channel;
      this.cruxGroupId = chat.id;
      this.cruxGroupAccessHash = chat.accessHash ?? bigInt(0);
      console.log(`[TELEGRAM] Created Crux AI group: ${this.cruxGroupId}`);
    }

    // Set group photo if avatar exists
    if (fs.existsSync(CRUX_AVATAR_PATH) && this.cruxGroupId) {
      try {
        const avatarBuffer = fs.readFileSync(CRUX_AVATAR_PATH);
        const file = await this.client.uploadFile({
          file: new CustomFile('crux-avatar.png', avatarBuffer.length, '', avatarBuffer),
          workers: 1,
        });
        await this.client.invoke(
          new Api.channels.EditPhoto({
            channel: new Api.InputChannel({
              channelId: this.cruxGroupId,
              accessHash: this.cruxGroupAccessHash ?? bigInt(0),
            }),
            photo: new Api.InputChatUploadedPhoto({ file }),
          }),
        );
        console.log('[TELEGRAM] Set group avatar');
      } catch (err) {
        console.warn('[TELEGRAM] Failed to set group avatar:', err);
      }
    }

    // Send welcome message
    if (this.cruxGroupId) {
      try {
        const welcomeMsg = await this.client.sendMessage(
          new Api.InputPeerChannel({
            channelId: this.cruxGroupId,
            accessHash: this.cruxGroupAccessHash ?? bigInt(0),
          }),
          {
            message:
              'Welcome to Crux AI! Send any message here and I will respond.',
          },
        );
        if (welcomeMsg?.id) this.sentMessageIds.add(welcomeMsg.id);
      } catch (err) {
        console.warn('[TELEGRAM] Failed to send welcome message:', err);
      }
    }
  }

  /**
   * Set up the NewMessage event handler, filtering to only the Crux group.
   */
  private setupMessageHandler(): void {
    if (!this.client) return;

    this.client.addEventHandler(
      async (event: NewMessageEvent) => {
        if (!this.onMessage) return;

        const message = event.message;

        // Skip messages we sent programmatically (AI responses)
        if (this.sentMessageIds.has(message.id)) {
          this.sentMessageIds.delete(message.id);
          return;
        }

        // Only process messages from the Crux group
        if (!this.cruxGroupId) return;
        const peer = message.peerId;
        if (!peer || !('channelId' in peer)) return;
        if ((peer as Api.PeerChannel).channelId.toString() !== this.cruxGroupId.toString()) return;

        // Skip non-outgoing messages (from other users, shouldn't happen in private group)
        // In a user client, the user's own messages are "out: true"
        if (!message.out) return;

        const displayName = loadTelegramConfig().displayName || 'User';

        const chatId = this.cruxGroupId.toString();
        const text = message.text || '';

        if (!text.trim()) return;

        const channelMsg: ChannelMessage = {
          channelType: 'telegram',
          channelUserId: chatId,
          displayName,
          text,
          isCommand: text.startsWith('/'),
          rawMessageId: message.id.toString(),
          timestamp: message.date * 1000,
        };

        console.log(
          `[TELEGRAM] Message from ${displayName}: ${text.substring(0, 50)}${text.length > 50 ? '...' : ''}`,
        );
        this.onMessage(channelMsg);
      },
      new NewMessage({}),
    );
  }

  async shutdown(): Promise<void> {
    if (this.client) {
      console.log('[TELEGRAM] Shutting down...');
      try {
        await this.client.disconnect();
      } catch {}
      this.client = null;
      this.connected = false;
      this.currentQR = null;
    }
  }

  async sendTextMessage(userId: string, text: string): Promise<void> {
    if (!this.client || !this.cruxGroupId) {
      throw new Error('Telegram not connected');
    }

    await this.enqueueSend(userId, async () => {
      const result = await this.client!.sendMessage(
        new Api.InputPeerChannel({
          channelId: this.cruxGroupId!,
          accessHash: this.cruxGroupAccessHash ?? bigInt(0),
        }),
        { message: text },
      );
      if (result?.id) this.sentMessageIds.add(result.id);
    });
  }

  async sendTypingIndicator(userId: string): Promise<void> {
    if (!this.client || !this.cruxGroupId) return;
    try {
      await this.client.invoke(
        new Api.messages.SetTyping({
          peer: new Api.InputPeerChannel({
            channelId: this.cruxGroupId,
            accessHash: this.cruxGroupAccessHash ?? bigInt(0),
          }),
          action: new Api.SendMessageTypingAction(),
        }),
      );
    } catch {
      // Non-critical
    }
  }

  async sendMenu(
    userId: string,
    title: string,
    body: string,
    _buttonText: string,
    items: MenuItem[],
  ): Promise<void> {
    if (!this.client || !this.cruxGroupId) {
      throw new Error('Telegram not connected');
    }

    // GramJS user client: send as formatted text (inline keyboards require bot API)
    const menuText = `**${title}**\n\n${body}\n\n${items.map((i) => `- ${i.title}`).join('\n')}`;
    await this.sendTextMessage(userId, menuText);
  }

  async sendFile(
    userId: string,
    buffer: Buffer,
    mimetype: string,
    filename: string,
    caption?: string,
  ): Promise<void> {
    if (!this.client || !this.cruxGroupId) {
      throw new Error('Telegram not connected');
    }

    await this.enqueueSend(userId, async () => {
      const peer = new Api.InputPeerChannel({
        channelId: this.cruxGroupId!,
        accessHash: this.cruxGroupAccessHash ?? bigInt(0),
      });

      const result = await this.client!.sendFile(peer, {
        file: new CustomFile(filename, buffer.length, '', buffer),
        caption: caption || '',
        forceDocument: !mimetype.startsWith('image/'),
      });
      if (result?.id) this.sentMessageIds.add(result.id);
    });
  }

  // ---------------------------------------------------------------------------
  // Rate-limiting send queue (1 msg/sec/chat)
  // ---------------------------------------------------------------------------

  private enqueueSend(chatId: string, fn: () => Promise<void>): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const queue = this.sendQueues.get(chatId) ?? [];
      queue.push({ fn, resolve, reject });
      this.sendQueues.set(chatId, queue);
      this.drainQueue(chatId);
    });
  }

  private async drainQueue(chatId: string): Promise<void> {
    if (this.sendQueueActive.get(chatId)) return;
    this.sendQueueActive.set(chatId, true);

    const queue = this.sendQueues.get(chatId);
    while (queue && queue.length > 0) {
      const entry = queue.shift()!;
      try {
        await entry.fn();
        entry.resolve();
      } catch (err) {
        entry.reject(err);
      }
      // Respect Telegram's rate limit
      if (queue.length > 0) {
        await new Promise((r) => setTimeout(r, 1000));
      }
    }

    this.sendQueueActive.set(chatId, false);
    this.sendQueues.delete(chatId);
  }
}
