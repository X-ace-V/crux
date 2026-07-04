// channels/telegram/telegramService.ts

import { Telegraf } from 'telegraf';
import axios from 'axios';
import type { ChannelAdapter, ChannelMessage, ChannelType, MenuItem } from '../../types/channel.js';
import { sendSSE } from '../../services/sse.js';
import { sendChannelError } from '../errors/channelErrors.js';
import {
  saveTelegramConfig,
  type TelegramConfig,
} from './telegramConfig.js';
import {
  completeTelegramLink,
  getLinkedTelegramUser,
  createTelegramAuthToken,
  unlinkTelegramByTelegramUser,
} from '../../services/storage/channelLinks.js';
import { ensureApprovedUser } from '../pairingStore.js';
import { createLogger, errMsg } from '../../utils/logger.js';

const log = createLogger('TELEGRAM');

// ── Error Classification ──
const FATAL_ERROR_PATTERN = /401|403|409|ETELEGRAM.*Unauthorized|bot was blocked/i;

// ── Queue Configuration ──
const SEND_QUEUE_DELAY_MS = 1_000;

interface SendQueueEntry {
  fn: () => Promise<void>;
  resolve: () => void;
  reject: (err: unknown) => void;
}

export class TelegramService implements ChannelAdapter {
  channelType: ChannelType = 'telegram';
  readonly ownerCruxUserId: string;

  onMessage: ((msg: ChannelMessage) => void) | null = null;
  onButtonPress: ((userId: string, buttonId: string) => void) | null = null;

  private bot: Telegraf;
  private connected = false;
  // True after the bot has reached a healthy state at least once. Gates
  // transient polling-error toasts so startup hiccups don't surface to users
  // before the bot has even finished its first successful poll.
  private hasConnectedSuccessfully = false;
  private botUsername = '';
  private ownerUsername: string;
  private suppressInitErrors: boolean;

  private sendQueues = new Map<string, SendQueueEntry[]>();
  private sendQueueActive = new Map<string, boolean>();

  constructor(
    botToken: string,
    ownerCruxUserId: string,
    username: string = '',
    options?: { suppressInitErrors?: boolean },
  ) {
    if (!botToken) {
      throw new Error('Telegram bot token is required (each Crux user supplies their own from BotFather).');
    }
    if (!ownerCruxUserId) {
      throw new Error('TelegramService requires a Crux user id - each user runs their own bot.');
    }
    this.bot = new Telegraf(botToken);
    this.ownerCruxUserId = ownerCruxUserId;
    this.ownerUsername = username;
    this.suppressInitErrors = options?.suppressInitErrors ?? false;
  }

  isConnected(): boolean {
    return this.connected;
  }

  getBotUsername(): string {
    return this.botUsername;
  }

  async initialize(): Promise<void> {
    this.setupMessageHandler();

    // Handle polling errors — classify as fatal or transient
    this.bot.catch((err: any) => {
      const msg = err?.message || String(err);
      log.error('Bot error:', msg);

      const isFatal = FATAL_ERROR_PATTERN.test(msg);
      if (isFatal) {
        this.connected = false;
        sendChannelError('telegram', 'AUTH_FAILED');
        sendSSE('telegram_status', { status: 'disconnected', reason: msg, ownerCruxUserId: this.ownerCruxUserId });
      } else if (this.hasConnectedSuccessfully) {
        // Suppress transient errors before the bot has been healthy at least
        // once — startup polling hiccups would otherwise toast users immediately.
        sendChannelError('telegram', 'BOT_POLLING_ERROR');
      }
    });

    // Launch with long polling (non-blocking — runs in background)
    // Catch polling errors (e.g. 409 from overlapping instances during dev restart)
    this.bot.launch().catch((err: any) => {
      log.error('Polling stopped:', err?.message || err);
      this.connected = false;
      if (!this.suppressInitErrors) sendChannelError('telegram', 'INIT_FAILED');
    });

    let botInfo;
    try {
      botInfo = await this.bot.telegram.getMe();
    } catch (err) {
      log.error('getMe() failed:', err);
      if (!this.suppressInitErrors) sendChannelError('telegram', 'INIT_FAILED');
      throw err;
    }
    this.botUsername = botInfo.username;
    this.connected = true;
    this.hasConnectedSuccessfully = true;

    const config: TelegramConfig = {
      botToken: (this.bot as any).token,
      botUsername: this.botUsername,
    };
    if (this.ownerUsername) saveTelegramConfig(this.ownerUsername, config);

    if (this.suppressInitErrors) log.debug(`Bot started: @${this.botUsername} (owner=${this.ownerCruxUserId})`);
    else log.info(`Bot started: @${this.botUsername} (owner=${this.ownerCruxUserId})`);
    sendSSE('telegram_status', { status: 'connected', botUsername: this.botUsername, ownerCruxUserId: this.ownerCruxUserId });
  }

  private setupMessageHandler(): void {
    // Handle /start — Flow A (deep-link from web) or Flow B (direct Telegram access)
    this.bot.start(async (ctx) => {
      const token = ctx.startPayload;
      const telegramUserId = ctx.from.id.toString();
      const displayName = buildDisplayName(ctx.from);

      // Flow A: Web → Telegram deep-link with token
      if (token) {
        try {
          const link = await completeTelegramLink(token, telegramUserId, displayName);
          if (!link) {
            ctx.reply('Link expired or invalid. Please generate a new one from the web interface.').catch(() => {});
            return;
          }

          await ensureApprovedUser('telegram', telegramUserId, displayName, link.userId);
          sendSSE('telegram_linked', { linkToken: token, telegramUserId });

          ctx.reply('Connected to Crux AI! You can start chatting now.').catch(() => {});
          log.info(`Deep-link paired: user ${telegramUserId}`);
        } catch (err) {
          log.error('Deep-link /start failed:', err);
          ctx.reply('Something went wrong. Please try again from the web interface.').catch(() => {});
        }
        return;
      }

      // Flow B: No token — check if already linked
      const existingLink = await getLinkedTelegramUser(telegramUserId);
      if (existingLink) {
        ctx.reply('Welcome back! You can start chatting now.').catch(() => {});
        return;
      }

      this.sendAuthPrompt(telegramUserId, displayName, ctx);
    });

    this.bot.command('logout', async (ctx) => {
      const telegramUserId = ctx.from.id.toString();
      const displayName = buildDisplayName(ctx.from);

      const linked = await getLinkedTelegramUser(telegramUserId);
      if (!linked) {
        ctx.reply('You are not currently linked to a Crux account.').catch(() => {});
        return;
      }

      await unlinkTelegramByTelegramUser(telegramUserId);
      sendSSE('telegram_unlinked', { telegramUserId });

      ctx.reply('Your Crux account has been unlinked. Send any message to link again.').catch(() => {});
      log.info(`User ${telegramUserId} unlinked via /logout`);
    });

    // Handle text messages (gated by auth)
    this.bot.on('text', async (ctx) => {
      if (!this.onMessage) return;

      const userId = ctx.from.id.toString();
      const displayName = buildDisplayName(ctx.from);
      const text = ctx.message.text;

      if (!text.trim()) return;

      const isAuthenticated = await this.checkAuthOrPrompt(userId, displayName, ctx);
      if (!isAuthenticated) return;

      const channelMsg: ChannelMessage = {
        channelType: 'telegram',
        channelUserId: userId,
        displayName,
        text,
        isCommand: text.startsWith('/'),
        rawMessageId: ctx.message.message_id.toString(),
        timestamp: ctx.message.date * 1000,
        ownerCruxUserId: this.ownerCruxUserId,
      };

      log.debug(`Message received (len=${text.length})`);
      this.onMessage(channelMsg);
    });

    // Handle photo attachments (gated by auth)
    this.bot.on('photo', async (ctx) => {
      if (!this.onMessage) return;

      const userId = ctx.from.id.toString();
      const displayName = buildDisplayName(ctx.from);

      const isAuthenticated = await this.checkAuthOrPrompt(userId, displayName, ctx);
      if (!isAuthenticated) return;

      const photo = ctx.message.photo[ctx.message.photo.length - 1];

      try {
        const fileLink = await ctx.telegram.getFileLink(photo.file_id);
        const { data } = await axios.get(fileLink.href, { responseType: 'arraybuffer', timeout: 30000, maxContentLength: 50 * 1024 * 1024, maxBodyLength: 50 * 1024 * 1024 });
        const buffer = Buffer.from(data);

        const channelMsg: ChannelMessage = {
          channelType: 'telegram',
          channelUserId: userId,
          displayName,
          text: ctx.message.caption || '',
          isCommand: false,
          rawMessageId: ctx.message.message_id.toString(),
          timestamp: ctx.message.date * 1000,
          fileAttachment: {
            buffer,
            mimetype: 'image/jpeg',
            filename: `photo_${photo.file_id}.jpg`,
          },
          ownerCruxUserId: this.ownerCruxUserId,
        };

        this.onMessage(channelMsg);
      } catch (err) {
        log.error('Failed to download photo:', err);
        sendChannelError('telegram', 'MEDIA_DOWNLOAD_FAILED');
      }
    });

    // Handle inline keyboard button presses (callback queries)
    this.bot.on('callback_query', async (ctx) => {
      if (!this.onButtonPress) return;

      const userId = ctx.from.id.toString();
      const data = (ctx.callbackQuery as any).data;
      if (!data) return;

      try {
        await ctx.answerCbQuery();
      } catch { /* ignore */ }

      this.onButtonPress(userId, data);
    });

    // Handle voice/audio messages (gated by auth)
    this.bot.on(['voice', 'audio'], async (ctx) => {
      if (!this.onMessage) return;

      const userId = ctx.from.id.toString();
      const displayName = buildDisplayName(ctx.from);

      const isAuthenticated = await this.checkAuthOrPrompt(userId, displayName, ctx);
      if (!isAuthenticated) return;

      const voice = (ctx.message as any).voice || (ctx.message as any).audio;
      if (!voice) return;

      try {
        const fileLink = await ctx.telegram.getFileLink(voice.file_id);
        const { data } = await axios.get(fileLink.href, { responseType: 'arraybuffer', timeout: 30000, maxContentLength: 50 * 1024 * 1024, maxBodyLength: 50 * 1024 * 1024 });
        const buffer = Buffer.from(data);
        const mimetype = voice.mime_type || 'audio/ogg';
        const filename = (ctx.message as any).audio?.file_name || `voice_${voice.file_id}.ogg`;

        const channelMsg: ChannelMessage = {
          channelType: 'telegram',
          channelUserId: userId,
          displayName,
          text: (ctx.message as any).caption || 'Sent a voice message',
          isCommand: false,
          rawMessageId: ctx.message.message_id.toString(),
          timestamp: ctx.message.date * 1000,
          fileAttachment: { buffer, mimetype, filename },
          ownerCruxUserId: this.ownerCruxUserId,
        };

        this.onMessage(channelMsg);
      } catch (err) {
        log.error('Failed to download voice/audio:', err);
        sendChannelError('telegram', 'MEDIA_DOWNLOAD_FAILED');
      }
    });

    // Handle video messages (gated by auth)
    this.bot.on(['video', 'video_note'], async (ctx) => {
      if (!this.onMessage) return;

      const userId = ctx.from.id.toString();
      const displayName = buildDisplayName(ctx.from);

      const isAuthenticated = await this.checkAuthOrPrompt(userId, displayName, ctx);
      if (!isAuthenticated) return;

      const video = (ctx.message as any).video || (ctx.message as any).video_note;
      if (!video) return;

      try {
        const fileLink = await ctx.telegram.getFileLink(video.file_id);
        const { data } = await axios.get(fileLink.href, { responseType: 'arraybuffer', timeout: 30000, maxContentLength: 50 * 1024 * 1024, maxBodyLength: 50 * 1024 * 1024 });
        const buffer = Buffer.from(data);
        const mimetype = video.mime_type || 'video/mp4';
        const filename = (ctx.message as any).video?.file_name || `video_${video.file_id}.mp4`;

        const channelMsg: ChannelMessage = {
          channelType: 'telegram',
          channelUserId: userId,
          displayName,
          text: (ctx.message as any).caption || 'Sent a video',
          isCommand: false,
          rawMessageId: ctx.message.message_id.toString(),
          timestamp: ctx.message.date * 1000,
          fileAttachment: { buffer, mimetype, filename },
          ownerCruxUserId: this.ownerCruxUserId,
        };

        this.onMessage(channelMsg);
      } catch (err) {
        log.error('Failed to download video:', err);
        sendChannelError('telegram', 'MEDIA_DOWNLOAD_FAILED');
      }
    });

    // Handle document attachments (gated by auth)
    this.bot.on('document', async (ctx) => {
      if (!this.onMessage) return;

      const userId = ctx.from.id.toString();
      const displayName = buildDisplayName(ctx.from);

      const isAuthenticated = await this.checkAuthOrPrompt(userId, displayName, ctx);
      if (!isAuthenticated) return;

      const doc = ctx.message.document;

      try {
        const fileLink = await ctx.telegram.getFileLink(doc.file_id);
        const { data } = await axios.get(fileLink.href, { responseType: 'arraybuffer', timeout: 30000, maxContentLength: 50 * 1024 * 1024, maxBodyLength: 50 * 1024 * 1024 });
        const buffer = Buffer.from(data);

        const channelMsg: ChannelMessage = {
          channelType: 'telegram',
          channelUserId: userId,
          displayName,
          text: ctx.message.caption || '',
          isCommand: false,
          rawMessageId: ctx.message.message_id.toString(),
          timestamp: ctx.message.date * 1000,
          fileAttachment: {
            buffer,
            mimetype: doc.mime_type || 'application/octet-stream',
            filename: doc.file_name || `file_${doc.file_id}`,
          },
          ownerCruxUserId: this.ownerCruxUserId,
        };

        this.onMessage(channelMsg);
      } catch (err) {
        log.error('Failed to download document:', err);
        sendChannelError('telegram', 'MEDIA_DOWNLOAD_FAILED');
      }
    });
  }

  private async checkAuthOrPrompt(telegramUserId: string, displayName: string, ctx: any): Promise<boolean> {
    const linked = await getLinkedTelegramUser(telegramUserId);
    if (linked) return true;

    await this.sendAuthPrompt(telegramUserId, displayName, ctx);
    return false;
  }

  private async sendAuthPrompt(telegramUserId: string, displayName: string, ctx: any): Promise<void> {
    const authToken = await createTelegramAuthToken(telegramUserId, displayName);
    // The /telegram-auth/:token landing page lives on the backend (see
    // routes/telegramAuthEntry.ts), so the bot link points at the API origin.
    // FRONTEND_URL is reserved for the universal /auth/callback success page.
    const { getPublicBackendUrl } = await import('../../utils/publicBackendUrl.js');
    const authUrl = `${getPublicBackendUrl()}/telegram-auth/${authToken.linkToken}`;
    const isHttps = authUrl.startsWith('https://');

    const message = [
      'Welcome to Crux AI! \u{1F916}',
      '',
      'To continue, you need to link your Telegram account with Crux.',
      '',
      isHttps
        ? 'Click the button below to get started.'
        : `Copy this link and open it in your browser:\n${authUrl}`,
      '',
      'This link will expire in 10 minutes.',
    ].join('\n');

    const options: any = {};
    if (isHttps) {
      options.parse_mode = 'HTML';
      options.reply_markup = {
        inline_keyboard: [
          [{ text: '\u{1F517} Link Account', url: authUrl }],
        ],
      };
    }

    ctx.reply(message, options).catch((err: unknown) => {
      log.error(`Failed to send auth prompt to ${telegramUserId}: ${errMsg(err)}`);
    });

    log.debug(`Auth prompt sent to user ${telegramUserId}`);
  }

  async shutdown(): Promise<void> {
    log.info('Shutting down bot...');
    try {
      this.bot.stop();
    } catch {}
    this.connected = false;
  }

  async sendTextMessage(userId: string, text: string): Promise<void> {
    if (!this.connected) throw new Error('Telegram bot not connected');

    await this.enqueueSend(userId, async () => {
      await this.bot.telegram.sendMessage(userId, text, { parse_mode: 'Markdown' });
    });
  }

  async sendAndTrackMessage(userId: string, text: string): Promise<string | null> {
    if (!this.connected) return null;
    try {
      const msg = await this.bot.telegram.sendMessage(userId, text);
      return String(msg.message_id);
    } catch { return null; }
  }

  async editMessage(userId: string, messageId: string, newText: string): Promise<void> {
    if (!this.connected) return;
    try {
      await this.bot.telegram.editMessageText(userId, Number(messageId), undefined, newText);
    } catch { /* edit may fail if text unchanged or message too old */ }
  }

  async sendTypingIndicator(userId: string): Promise<void> {
    if (!this.connected) return;
    try {
      await this.bot.telegram.sendChatAction(userId, 'typing');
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
    if (!this.connected) throw new Error('Telegram bot not connected');

    const inlineKeyboard = items.map((item) => [
      { text: item.title, callback_data: item.id },
    ]);

    await this.enqueueSend(userId, async () => {
      await this.bot.telegram.sendMessage(
        userId,
        `*${title}*\n\n${body}`,
        {
          parse_mode: 'Markdown',
          reply_markup: { inline_keyboard: inlineKeyboard },
        },
      );
    });
  }

  async sendFile(
    userId: string,
    buffer: Buffer,
    mimetype: string,
    filename: string,
    caption?: string,
  ): Promise<void> {
    if (!this.connected) throw new Error('Telegram bot not connected');

    await this.enqueueSend(userId, async () => {
      if (mimetype.startsWith('image/')) {
        await this.bot.telegram.sendPhoto(
          userId,
          { source: buffer, filename },
          { caption },
        );
      } else {
        await this.bot.telegram.sendDocument(
          userId,
          { source: buffer, filename },
          { caption },
        );
      }
    });
  }

  // ── Rate-limiting send queue (1 msg/sec/chat) ──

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
        sendChannelError('telegram', 'SEND_FAILED');
        entry.reject(err);
      }
      if (queue.length > 0) {
        await new Promise((resolve) => setTimeout(resolve, SEND_QUEUE_DELAY_MS));
      }
    }

    this.sendQueueActive.set(chatId, false);
    this.sendQueues.delete(chatId);
  }
}

const buildDisplayName = (from: { first_name: string; last_name?: string }): string =>
  [from.first_name, from.last_name].filter(Boolean).join(' ');
