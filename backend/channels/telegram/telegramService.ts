// channels/telegram/telegramService.ts

import { Telegraf } from 'telegraf';
import type { ChannelAdapter, ChannelMessage, ChannelType, MenuItem } from '../types.js';
import { sendSSE } from '../../services/sse.js';
import {
  saveTelegramConfig,
  type TelegramConfig,
} from './telegramConfig.js';

interface SendQueueEntry {
  fn: () => Promise<void>;
  resolve: () => void;
  reject: (err: unknown) => void;
}

export class TelegramService implements ChannelAdapter {
  channelType: ChannelType = 'telegram';

  onMessage: ((msg: ChannelMessage) => void) | null = null;
  onButtonPress: ((userId: string, buttonId: string) => void) | null = null;

  private bot: Telegraf;
  private connected = false;
  private botUsername = '';

  private sendQueues = new Map<string, SendQueueEntry[]>();
  private sendQueueActive = new Map<string, boolean>();

  constructor(botToken: string) {
    if (!botToken) {
      throw new Error('TELEGRAM_BOT_TOKEN is required. Get it from @BotFather on Telegram.');
    }
    this.bot = new Telegraf(botToken);
  }

  isConnected(): boolean {
    return this.connected;
  }

  getBotUsername(): string {
    return this.botUsername;
  }

  async initialize(): Promise<void> {
    this.setupMessageHandler();

    // Launch with long polling (non-blocking — runs in background)
    this.bot.launch();

    // Wait for bot info to be available
    const botInfo = await this.bot.telegram.getMe();
    this.botUsername = botInfo.username;
    this.connected = true;

    // Persist config
    const config: TelegramConfig = {
      botToken: (this.bot as any).token,
      botUsername: this.botUsername,
    };
    saveTelegramConfig(config);

    console.log(`[TELEGRAM] Bot started: @${this.botUsername}`);
    sendSSE('telegram_status', { status: 'connected', botUsername: this.botUsername });
  }

  private setupMessageHandler(): void {
    // Handle /start with deep-link token for web-to-bot pairing
    this.bot.start(async (ctx) => {
      const token = ctx.startPayload;
      if (!token) {
        ctx.reply('Please connect from the Crux web interface first.').catch(() => {});
        return;
      }

      try {
        const { completeTelegramLink } = await import('../../services/storage/database.js');
        const { createPairingCode, setUserStatus } = await import('../pairingStore.js');

        const telegramUserId = ctx.from.id.toString();
        const displayName = buildDisplayName(ctx.from);

        const link = completeTelegramLink(token, telegramUserId, displayName);
        if (!link) {
          ctx.reply('Link expired or invalid. Please generate a new one from the web interface.').catch(() => {});
          return;
        }

        createPairingCode('telegram', telegramUserId, displayName);
        setUserStatus('telegram', telegramUserId, 'approved');
        sendSSE('telegram_linked', { linkToken: token, telegramUserId });

        ctx.reply('Connected to Crux AI! You can start chatting now.').catch(() => {});
        console.log(`[TELEGRAM] Deep-link paired: ${displayName} (${telegramUserId}) via token ${token}`);
      } catch (err) {
        console.error('[TELEGRAM] Deep-link /start failed:', err);
        ctx.reply('Something went wrong. Please try again from the web interface.').catch(() => {});
      }
    });

    // Handle text messages
    this.bot.on('text', (ctx) => {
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
      };

      console.log(
        `[TELEGRAM] Message from ${displayName} (${userId}): ${text.substring(0, 50)}${text.length > 50 ? '...' : ''}`,
      );
      this.onMessage(channelMsg);
    });

    // Handle photo attachments
    this.bot.on('photo', async (ctx) => {
      if (!this.onMessage) return;

      const userId = ctx.from.id.toString();
      const displayName = buildDisplayName(ctx.from);
      const photo = ctx.message.photo[ctx.message.photo.length - 1]; // highest resolution

      try {
        const fileLink = await ctx.telegram.getFileLink(photo.file_id);
        const response = await fetch(fileLink.href);
        const buffer = Buffer.from(await response.arrayBuffer());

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
        };

        this.onMessage(channelMsg);
      } catch (err) {
        console.error('[TELEGRAM] Failed to download photo:', err);
      }
    });

    // Handle document attachments
    this.bot.on('document', async (ctx) => {
      if (!this.onMessage) return;

      const userId = ctx.from.id.toString();
      const displayName = buildDisplayName(ctx.from);
      const doc = ctx.message.document;

      try {
        const fileLink = await ctx.telegram.getFileLink(doc.file_id);
        const response = await fetch(fileLink.href);
        const buffer = Buffer.from(await response.arrayBuffer());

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
        };

        this.onMessage(channelMsg);
      } catch (err) {
        console.error('[TELEGRAM] Failed to download document:', err);
      }
    });
  }

  async shutdown(): Promise<void> {
    console.log('[TELEGRAM] Shutting down bot...');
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
        entry.reject(err);
      }
      if (queue.length > 0) {
        await new Promise((r) => setTimeout(r, 1000));
      }
    }

    this.sendQueueActive.set(chatId, false);
    this.sendQueues.delete(chatId);
  }
}

const buildDisplayName = (from: { first_name: string; last_name?: string }): string =>
  [from.first_name, from.last_name].filter(Boolean).join(' ');
