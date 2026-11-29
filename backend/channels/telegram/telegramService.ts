// channels/telegram/telegramService.ts

import { Telegraf } from 'telegraf';
import axios from 'axios';
import type { ChannelAdapter, ChannelMessage, ChannelType, MenuItem } from '../../types/channel.js';
import { sendChannelError } from '../errors/channelErrors.js';
import { parsePairCommand, redeemPairingCode } from '../channelPairing.js';
import { createLogger, errMsg } from '../../utils/logger.js';

const log = createLogger('TELEGRAM');

// ── Error Classification ──
const FATAL_ERROR_PATTERN = /401|403|409|ETELEGRAM.*Unauthorized|bot was blocked/i;

// ── Queue Configuration ──
const SEND_QUEUE_DELAY_MS = 1_000;

export const NOT_PAIRED_REPLY = 'This bot is not paired with you. To pair, open Crux > Settings > Remote > Telegram, get a pairing code and send /pair <code> here.';

interface SendQueueEntry {
  fn: () => Promise<void>;
  resolve: () => void;
  reject: (err: unknown) => void;
}

export interface TelegramServiceOptions {
  // Telegram user id of the paired owner; only this private chat reaches the agent.
  pairedUserId?: string;
  onPaired?: (telegramUserId: string, displayName: string, handle: string) => void;
  onStatus?: (status: 'connected' | 'error', error?: string) => void;
  // Tests point this at a fake Bot API on loopback.
  apiRoot?: string;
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
  private stopped = false;
  private pairedUserId: string;
  private options: TelegramServiceOptions;

  private sendQueues = new Map<string, SendQueueEntry[]>();
  private sendQueueActive = new Map<string, boolean>();

  constructor(botToken: string, ownerCruxUserId: string, options: TelegramServiceOptions = {}) {
    if (!botToken) throw new Error('Telegram bot token is required (create a bot with @BotFather).');
    this.bot = new Telegraf(botToken, options.apiRoot ? { telegram: { apiRoot: options.apiRoot } } : {});
    this.ownerCruxUserId = ownerCruxUserId;
    this.pairedUserId = options.pairedUserId ?? '';
    this.options = options;
  }

  isConnected(): boolean {
    return this.connected;
  }

  getBotUsername(): string {
    return this.botUsername;
  }

  /** getMe first so a bad token fails here, before polling starts. */
  async initialize(): Promise<void> {
    const botInfo = await this.bot.telegram.getMe();
    this.bot.botInfo = botInfo;
    this.botUsername = botInfo.username;

    this.setupMessageHandler();

    // Handle polling errors — classify as fatal or transient
    this.bot.catch((err: any) => {
      const msg = err?.message || String(err);
      log.error('Bot error:', msg);
      if (FATAL_ERROR_PATTERN.test(msg)) {
        this.connected = false;
        this.options.onStatus?.('error', msg);
        sendChannelError('telegram', 'AUTH_FAILED');
      } else if (this.hasConnectedSuccessfully) {
        sendChannelError('telegram', 'BOT_POLLING_ERROR');
      }
    });

    // Long polling, no webhook. Not bot.launch(): it starts polling after its own
    // awaits, so a stop() in between throws "Bot is not running!" and the poller
    // starts anyway, orphaned. Here polling exists once initialize() resolves.
    await this.bot.telegram.deleteWebhook();
    if (this.stopped) return;
    // shortcut: startPolling is private in telegraf's typings (public in its JS); re-check on telegraf upgrades.
    (this.bot as unknown as { startPolling(): Promise<void> }).startPolling().catch((err: any) => {
      const msg = err?.message || String(err);
      log.error('Polling stopped:', msg);
      this.connected = false;
      this.options.onStatus?.('error', msg);
    });

    this.connected = true;
    this.hasConnectedSuccessfully = true;
    log.info(`Bot started: @${this.botUsername}`);
    this.options.onStatus?.('connected');
  }

  private setupMessageHandler(): void {
    // Single gate in front of every handler: private chats only; pairing commands
    // are handled here; everything else passes only for the paired user.
    this.bot.use(async (ctx, next) => {
      if (!ctx.from || ctx.chat?.type !== 'private') return;
      const senderId = String(ctx.from.id);
      const text = ctx.message && 'text' in ctx.message ? ctx.message.text : '';
      const code = text ? parsePairCommand(text) : null;
      if (code !== null) {
        await this.handlePairAttempt(ctx, senderId, buildDisplayName(ctx.from), code);
        return;
      }
      if (this.isAuthorizedSender(senderId)) return next();
      log.debug('Dropped update from an unpaired chat');
      if (text) await ctx.reply(NOT_PAIRED_REPLY).catch(() => {});
    });

    this.bot.start((ctx) => {
      ctx.reply('You are paired with Crux. Send a message to start.').catch(() => {});
    });

    // Handle text messages (gated by auth)
    this.bot.on('text', async (ctx) => {
      if (!this.onMessage) return;

      const userId = ctx.from.id.toString();
      const displayName = buildDisplayName(ctx.from);
      const text = ctx.message.text;

      if (!text.trim()) return;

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

  private async handlePairAttempt(ctx: any, senderId: string, displayName: string, code: string): Promise<void> {
    const result = redeemPairingCode('telegram', senderId, code);
    let reply: string;
    if (result === 'paired') {
      // Persist first: if that throws, the sender is not authorized either.
      this.options.onPaired?.(senderId, displayName, ctx.from?.username ? `@${ctx.from.username}` : '');
      this.pairedUserId = senderId;
      log.info('Paired a Telegram chat');
      reply = 'Paired with Crux. Messages you send here now go to your Crux agent.';
    } else if (result === 'rate_limited') {
      reply = 'Too many pairing attempts. Wait a few minutes and try again.';
    } else {
      reply = 'That pairing code is wrong or expired. Get a new one in Crux > Settings > Remote > Telegram.';
    }
    await ctx.reply(reply).catch((err: unknown) => log.warn(`pairing reply failed: ${errMsg(err)}`));
  }

  isAuthorizedSender(telegramUserId: string): boolean {
    return !!this.pairedUserId && telegramUserId === this.pairedUserId;
  }

  async shutdown(): Promise<void> {
    log.info('Shutting down bot...');
    this.stopped = true;
    try {
      this.bot.stop();
    } catch { /* never started polling */ }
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
