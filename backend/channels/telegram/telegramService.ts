// channels/telegram/telegramService.ts
// Telegram adapter using grammY (long-polling bot)

import { Bot, InlineKeyboard, InputFile } from 'grammy';
import type { ChannelAdapter, ChannelMessage, ChannelType, MenuItem } from '../types.js';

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

/**
 * Per-user send queue to respect Telegram's ~1 msg/sec/chat rate limit.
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

  private bot: Bot | null = null;
  private connected = false;
  private token: string;
  private _botUsername: string | null = null;

  /** Per-chat send queues keyed by chatId */
  private sendQueues = new Map<string, SendQueueEntry[]>();
  private sendQueueActive = new Map<string, boolean>();

  /**
   * @param token  Bot token from BotFather. Falls back to env TELEGRAM_BOT_TOKEN.
   */
  constructor(token?: string) {
    const resolved = token || process.env.TELEGRAM_BOT_TOKEN || '';
    if (!resolved) {
      throw new Error('Telegram bot token is required');
    }
    this.token = resolved;
  }

  isConnected(): boolean {
    return this.connected;
  }

  /** The bot token this instance was created with */
  getBotToken(): string {
    return this.token;
  }

  /** The bot's @username (available after initialize) */
  getBotUsername(): string | null {
    return this._botUsername;
  }

  async initialize(): Promise<void> {
    const token = this.token;

    console.log('[TELEGRAM] Initializing...');

    this.bot = new Bot(token);

    // --- Incoming text messages ---
    this.bot.on('message:text', (ctx) => {
      if (!this.onMessage) return;

      const chatId = String(ctx.chat.id);
      const from = ctx.from;
      const displayName = [from?.first_name, from?.last_name].filter(Boolean).join(' ')
        || from?.username
        || chatId;
      const text = ctx.message.text;

      const channelMsg: ChannelMessage = {
        channelType: 'telegram',
        channelUserId: chatId,
        displayName,
        text,
        isCommand: text.startsWith('/'),
        rawMessageId: String(ctx.message.message_id),
        timestamp: ctx.message.date * 1000,
      };

      console.log(`[TELEGRAM] Message from ${displayName}: ${text.substring(0, 50)}${text.length > 50 ? '...' : ''}`);
      this.onMessage(channelMsg);
    });

    // --- Incoming photos ---
    this.bot.on('message:photo', async (ctx) => {
      if (!this.onMessage) return;

      const chatId = String(ctx.chat.id);
      const from = ctx.from;
      const displayName = [from?.first_name, from?.last_name].filter(Boolean).join(' ')
        || from?.username
        || chatId;

      try {
        // Get the highest-resolution photo (last in the array)
        const photos = ctx.message.photo;
        const photo = photos[photos.length - 1];
        const file = await ctx.api.getFile(photo.file_id);
        const fileUrl = `https://api.telegram.org/file/bot${token}/${file.file_path}`;

        const response = await fetch(fileUrl);
        const arrayBuffer = await response.arrayBuffer();
        const buffer = Buffer.from(arrayBuffer);

        const ext = file.file_path?.split('.').pop() || 'jpg';
        const mimetype = `image/${ext === 'jpg' ? 'jpeg' : ext}`;
        const filename = `photo-${Date.now()}.${ext}`;
        const caption = ctx.message.caption || '';

        const channelMsg: ChannelMessage = {
          channelType: 'telegram',
          channelUserId: chatId,
          displayName,
          text: caption || `Sent a photo: ${filename}`,
          isCommand: false,
          rawMessageId: String(ctx.message.message_id),
          timestamp: ctx.message.date * 1000,
          fileAttachment: { buffer, mimetype, filename },
        };

        console.log(`[TELEGRAM] Photo received from ${displayName}: ${filename} (${mimetype})`);
        this.onMessage(channelMsg);
      } catch (err) {
        console.error(`[TELEGRAM] Failed to download photo from ${displayName}:`, err);
      }
    });

    // --- Incoming documents ---
    this.bot.on('message:document', async (ctx) => {
      if (!this.onMessage) return;

      const chatId = String(ctx.chat.id);
      const from = ctx.from;
      const displayName = [from?.first_name, from?.last_name].filter(Boolean).join(' ')
        || from?.username
        || chatId;

      try {
        const doc = ctx.message.document;
        const file = await ctx.api.getFile(doc.file_id);
        const fileUrl = `https://api.telegram.org/file/bot${token}/${file.file_path}`;

        const response = await fetch(fileUrl);
        const arrayBuffer = await response.arrayBuffer();
        const buffer = Buffer.from(arrayBuffer);

        const mimetype = doc.mime_type || 'application/octet-stream';
        const filename = doc.file_name || `file-${Date.now()}.${mimeToExt(mimetype)}`;
        const caption = ctx.message.caption || '';

        const channelMsg: ChannelMessage = {
          channelType: 'telegram',
          channelUserId: chatId,
          displayName,
          text: caption || `Sent a file: ${filename}`,
          isCommand: false,
          rawMessageId: String(ctx.message.message_id),
          timestamp: ctx.message.date * 1000,
          fileAttachment: { buffer, mimetype, filename },
        };

        console.log(`[TELEGRAM] Document received from ${displayName}: ${filename} (${mimetype})`);
        this.onMessage(channelMsg);
      } catch (err) {
        console.error(`[TELEGRAM] Failed to download document from ${displayName}:`, err);
      }
    });

    // --- Callback queries (inline keyboard button presses) ---
    this.bot.on('callback_query:data', async (ctx) => {
      const chatId = String(ctx.callbackQuery.message?.chat.id ?? ctx.from.id);
      const data = ctx.callbackQuery.data;

      // Acknowledge the callback to remove the loading spinner
      await ctx.answerCallbackQuery().catch(() => {});

      if (this.onButtonPress) {
        this.onButtonPress(chatId, data);
      }
    });

    // Handle bot errors
    this.bot.catch((err) => {
      console.error('[TELEGRAM] Bot error:', err.message);
    });

    // Validate token by fetching bot info before starting polling
    const me = await this.bot.api.getMe();
    this._botUsername = me.username ?? null;
    console.log(`[TELEGRAM] Bot authenticated as @${this._botUsername}`);

    // Start long-polling (non-blocking)
    this.bot.start({
      onStart: () => {
        this.connected = true;
        console.log('[TELEGRAM] Connected successfully (long-polling)');
      },
    });

    this.connected = true;
  }

  async shutdown(): Promise<void> {
    if (this.bot) {
      console.log('[TELEGRAM] Shutting down...');
      this.bot.stop();
      this.bot = null;
      this.connected = false;
    }
  }

  async sendTextMessage(userId: string, text: string): Promise<void> {
    if (!this.bot) throw new Error('Telegram bot not connected');

    await this.enqueueSend(userId, async () => {
      await this.bot!.api.sendMessage(Number(userId), text, {
        parse_mode: 'Markdown',
      });
    });
  }

  async sendTypingIndicator(userId: string): Promise<void> {
    if (!this.bot) return;
    try {
      await this.bot.api.sendChatAction(Number(userId), 'typing');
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
    if (!this.bot) throw new Error('Telegram bot not connected');

    const keyboard = new InlineKeyboard();
    for (const item of items) {
      keyboard.text(item.title, item.id).row();
    }

    await this.enqueueSend(userId, async () => {
      await this.bot!.api.sendMessage(
        Number(userId),
        `*${title}*\n\n${body}`,
        { parse_mode: 'Markdown', reply_markup: keyboard },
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
    if (!this.bot) throw new Error('Telegram bot not connected');

    await this.enqueueSend(userId, async () => {
      const chatId = Number(userId);
      const inputFile = new InputFile(buffer, filename);

      if (mimetype.startsWith('image/')) {
        await this.bot!.api.sendPhoto(chatId, inputFile, { caption });
      } else {
        await this.bot!.api.sendDocument(chatId, inputFile, { caption });
      }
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
      // Respect Telegram's rate limit: ~1 msg/sec per chat
      if (queue.length > 0) {
        await new Promise((r) => setTimeout(r, 1000));
      }
    }

    this.sendQueueActive.set(chatId, false);
    this.sendQueues.delete(chatId);
  }
}
