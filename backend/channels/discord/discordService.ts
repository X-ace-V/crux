// channels/discord/discordService.ts

import {
  Client,
  GatewayIntentBits,
  Partials,
  AttachmentBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Events,
} from 'discord.js';
import type { Message, Interaction } from 'discord.js';
import axios from 'axios';
import type { ChannelAdapter, ChannelMessage, ChannelType, MenuItem } from '../../types/channel.js';
import { sendSSE } from '../../services/sse.js';
import { sendChannelError } from '../errors/channelErrors.js';
import { saveDiscordConfig, type DiscordConfig } from './discordConfig.js';
import { FRONTEND_URL } from '../../config.js';
import { getLinkedDiscordUser } from '../../services/storage/channelLinks.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('DISCORD');

// ── Discord API Limits ──
const MESSAGE_CHAR_LIMIT = 2000;
const BUTTON_LABEL_CHAR_LIMIT = 80;
const MAX_BUTTONS_PER_ROW = 5;
const MAX_BUTTON_ROWS = 5;

// ── Timeouts & Queue Limits ──
const READY_TIMEOUT_MS = 30_000;
const SEND_QUEUE_DELAY_MS = 1_000;
const MAX_PENDING_RETRY_MESSAGES = 50;

interface SendQueueEntry {
  fn: () => Promise<void>;
  resolve: () => void;
  reject: (err: unknown) => void;
}

export class DiscordService implements ChannelAdapter {
  channelType: ChannelType = 'discord';
  readonly ownerCruxUserId: string;

  onMessage: ((msg: ChannelMessage) => void) | null = null;
  onButtonPress: ((userId: string, buttonId: string) => void) | null = null;

  private client: Client;
  private botToken: string;
  private connected = false;
  // True after the bot has reached a healthy state at least once. Gates
  // transient client-error toasts so startup hiccups don't surface to users
  // before the bot has even finished its first successful login.
  private hasConnectedSuccessfully = false;
  private botUsername = '';
  private botId = '';

  private ownerUsername: string;
  private suppressInitErrors: boolean;
  private dmChannels = new Map<string, string>();

  private sendQueues = new Map<string, SendQueueEntry[]>();
  private sendQueueActive = new Map<string, boolean>();

  // Queued during disconnect — drained on ShardResume
  private pendingRetry: Array<{ userId: string; text: string }> = [];

  constructor(
    botToken: string,
    ownerCruxUserId: string,
    username: string = '',
    options?: { suppressInitErrors?: boolean },
  ) {
    if (!botToken) {
      throw new Error('Discord bot token is required (each Crux user supplies their own from the Developer Portal).');
    }
    if (!ownerCruxUserId) {
      throw new Error('DiscordService requires a Crux user id - each user runs their own bot.');
    }
    this.botToken = botToken;
    this.ownerCruxUserId = ownerCruxUserId;
    this.ownerUsername = username;
    this.suppressInitErrors = options?.suppressInitErrors ?? false;
    this.client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.DirectMessages,
        GatewayIntentBits.MessageContent,
      ],
      partials: [Partials.Channel, Partials.Message, Partials.User],
    });
  }

  isConnected(): boolean {
    return this.connected;
  }

  getBotUsername(): string {
    return this.botUsername;
  }

  getBotId(): string {
    return this.botId;
  }

  async initialize(): Promise<void> {
    this.setupEventHandlers();

    let readyTimeout: ReturnType<typeof setTimeout>;

    const readyPromise = new Promise<void>((resolve, reject) => {
      readyTimeout = setTimeout(() => reject(new Error('Discord client ready timeout')), READY_TIMEOUT_MS);
      this.client.once(Events.ClientReady, () => {
        clearTimeout(readyTimeout);
        resolve();
      });
    });

    try {
      await this.client.login(this.botToken);
    } catch (err) {
      clearTimeout(readyTimeout!);
      log.error('Login failed:', err);
      if (!this.suppressInitErrors) sendChannelError('discord', 'INIT_FAILED');
      throw err;
    }

    await readyPromise;

    const user = this.client.user!;
    this.botUsername = user.username;
    this.botId = user.id;
    this.connected = true;
    this.hasConnectedSuccessfully = true;

    const config: DiscordConfig = {
      botToken: this.botToken,
      botUsername: this.botUsername,
      botId: this.botId,
    };
    if (this.ownerUsername) saveDiscordConfig(this.ownerUsername, config);

    if (this.suppressInitErrors) log.debug(`Bot started: ${this.botUsername} (${this.botId}) (owner=${this.ownerCruxUserId})`);
    else log.info(`Bot started: ${this.botUsername} (${this.botId}) (owner=${this.ownerCruxUserId})`);
    sendSSE('discord_status', { status: 'connected', botUsername: this.botUsername, ownerCruxUserId: this.ownerCruxUserId });
  }

  private setupEventHandlers(): void {
    this.client.on(Events.MessageCreate, async (message: Message) => {
      if (message.author.bot) return;
      if (!this.onMessage) return;

      const userId = message.author.id;
      const displayName = message.author.globalName || message.author.username;
      const isDM = !message.guild;

      if (!isDM) {
        log.debug(`Ignoring guild message from user ${userId}`);
        return;
      }

      log.debug(`DM received from user ${userId}`);

      // Gate behind auth — only linked users can chat
      const linked = await getLinkedDiscordUser(userId);
      if (!linked) {
        await this.sendAuthPrompt(userId, message);
        return;
      }

      const text = message.content.trim();

      this.dmChannels.set(userId, message.channel.id);

      if (message.attachments.size > 0) {
        const attachment = message.attachments.first()!;
        try {
          const { data } = await axios.get(attachment.url, { responseType: 'arraybuffer', timeout: 30000, maxContentLength: 50 * 1024 * 1024 });
          const buffer = Buffer.from(data);

          const channelMsg: ChannelMessage = {
            channelType: 'discord',
            channelUserId: userId,
            displayName,
            text: text || attachment.name || '',
            isCommand: false,
            rawMessageId: message.id,
            timestamp: message.createdTimestamp,
            fileAttachment: {
              buffer,
              mimetype: attachment.contentType || 'application/octet-stream',
              filename: attachment.name || 'attachment',
            },
            ownerCruxUserId: this.ownerCruxUserId,
          };

          this.onMessage(channelMsg);
          return;
        } catch (err) {
          log.error('Failed to download attachment:', err);
          sendChannelError('discord', 'MEDIA_DOWNLOAD_FAILED');
        }
      }

      if (!text) return;

      const channelMsg: ChannelMessage = {
        channelType: 'discord',
        channelUserId: userId,
        displayName,
        text,
        isCommand: text.startsWith('/'),
        rawMessageId: message.id,
        timestamp: message.createdTimestamp,
        ownerCruxUserId: this.ownerCruxUserId,
      };

      log.debug(`Message received from user ${userId} (len=${text.length})`);
      this.onMessage(channelMsg);
    });

    this.client.on(Events.InteractionCreate, async (interaction: Interaction) => {
      if (!interaction.isButton()) return;
      if (!this.onButtonPress) return;

      const userId = interaction.user.id;
      const buttonId = interaction.customId;

      try {
        await interaction.deferUpdate();
      } catch { /* ignore */ }

      this.onButtonPress(userId, buttonId);
    });

    this.client.on(Events.ShardDisconnect, () => {
      log.warn('Bot disconnected');
      this.connected = false;
      sendSSE('discord_status', { status: 'disconnected', ownerCruxUserId: this.ownerCruxUserId });
    });

    this.client.on(Events.ShardResume, () => {
      log.info('Bot reconnected');
      this.connected = true;
      sendSSE('discord_status', { status: 'connected', botUsername: this.botUsername, ownerCruxUserId: this.ownerCruxUserId });

      if (this.pendingRetry.length > 0) {
        log.info(`Draining ${this.pendingRetry.length} pending messages after reconnect`);
        const pending = [...this.pendingRetry];
        this.pendingRetry = [];
        for (const { userId, text } of pending) {
          this.sendTextMessage(userId, text).catch(err => {
            log.error(`Failed to send retry message to ${userId}:`, err);
          });
        }
      }
    });

    this.client.on(Events.Error, (err) => {
      log.error('Client error:', err.message);
      // Suppress transient errors before the bot has been healthy at least
      // once — startup hiccups would otherwise toast users immediately.
      if (this.hasConnectedSuccessfully) {
        sendChannelError('discord', 'BOT_POLLING_ERROR');
      }
    });
  }

  private async sendAuthPrompt(userId: string, message: Message): Promise<void> {
    const linkUrl = `${FRONTEND_URL}/settings/connectors`;

    await message.reply(
      [
        'Welcome to Crux AI!',
        '',
        'To use this bot, link your Discord account with Crux first:',
        '',
        `1. Go to ${linkUrl}`,
        '2. Click **Connect** on Discord',
        '3. Authorize with Discord',
        '',
        'Once linked, come back and start chatting!',
      ].join('\n'),
    );

    log.debug(`Auth prompt sent to ${userId}`);
  }

  async shutdown(): Promise<void> {
    log.info('Shutting down bot...');
    try {
      this.client.destroy();
    } catch { /* ignore */ }
    this.connected = false;
    sendSSE('discord_status', { status: 'disconnected', ownerCruxUserId: this.ownerCruxUserId });
  }

  private async getReplyChannel(userId: string): Promise<string> {
    const cached = this.dmChannels.get(userId);
    if (cached) return cached;

    const user = await this.client.users.fetch(userId);
    const dm = await user.createDM();
    this.dmChannels.set(userId, dm.id);
    return dm.id;
  }

  async sendTextMessage(userId: string, text: string): Promise<void> {
    if (!this.connected) {
      if (this.pendingRetry.length < MAX_PENDING_RETRY_MESSAGES) {
        this.pendingRetry.push({ userId, text });
        log.debug(`Queued message for ${userId} (bot disconnected, ${this.pendingRetry.length} pending)`);
      }
      return;
    }

    await this.enqueueSend(userId, async () => {
      const channelId = await this.getReplyChannel(userId);
      const channel = await this.client.channels.fetch(channelId);
      if (!channel || !channel.isTextBased()) throw new Error('Invalid DM channel');

      if (text.length <= MESSAGE_CHAR_LIMIT) {
        await (channel as any).send(text);
      } else {
        const chunks = splitDiscordMessage(text, MESSAGE_CHAR_LIMIT);
        for (const chunk of chunks) {
          await (channel as any).send(chunk);
        }
      }
    });
  }

  async sendAndTrackMessage(userId: string, text: string): Promise<string | null> {
    if (!this.connected) return null;
    try {
      const channelId = await this.getReplyChannel(userId);
      const channel = await this.client.channels.fetch(channelId);
      if (!channel || !channel.isTextBased()) return null;
      const msg = await (channel as any).send(text.substring(0, MESSAGE_CHAR_LIMIT));
      return msg.id;
    } catch { return null; }
  }

  async editMessage(userId: string, messageId: string, newText: string): Promise<void> {
    if (!this.connected) return;
    try {
      const channelId = await this.getReplyChannel(userId);
      const channel = await this.client.channels.fetch(channelId);
      if (!channel || !channel.isTextBased()) return;
      const msg = await (channel as any).messages.fetch(messageId);
      await msg.edit(newText.substring(0, MESSAGE_CHAR_LIMIT));
    } catch { /* edit may fail */ }
  }

  async sendTypingIndicator(userId: string): Promise<void> {
    if (!this.connected) return;
    try {
      const channelId = await this.getReplyChannel(userId);
      const channel = await this.client.channels.fetch(channelId);
      if (channel && channel.isTextBased()) {
        await (channel as any).sendTyping();
      }
    } catch { /* non-critical */ }
  }

  async sendMenu(
    userId: string,
    title: string,
    body: string,
    _buttonText: string,
    items: MenuItem[],
  ): Promise<void> {
    if (!this.connected) throw new Error('Discord bot not connected');

    await this.enqueueSend(userId, async () => {
      const channelId = await this.getReplyChannel(userId);
      const channel = await this.client.channels.fetch(channelId);
      if (!channel || !channel.isTextBased()) throw new Error('Invalid DM channel');

      const rows: ActionRowBuilder<ButtonBuilder>[] = [];
      for (let i = 0; i < items.length && rows.length < MAX_BUTTON_ROWS; i += MAX_BUTTONS_PER_ROW) {
        const row = new ActionRowBuilder<ButtonBuilder>();
        const slice = items.slice(i, i + MAX_BUTTONS_PER_ROW);
        for (const item of slice) {
          row.addComponents(
            new ButtonBuilder()
              .setCustomId(item.id)
              .setLabel(item.title.substring(0, BUTTON_LABEL_CHAR_LIMIT))
              .setStyle(ButtonStyle.Secondary),
          );
        }
        rows.push(row);
      }

      await (channel as any).send({
        content: `**${title}**\n\n${body}`,
        components: rows,
      });
    });
  }

  async sendFile(
    userId: string,
    buffer: Buffer,
    _mimetype: string,
    filename: string,
    caption?: string,
  ): Promise<void> {
    if (!this.connected) throw new Error('Discord bot not connected');

    await this.enqueueSend(userId, async () => {
      const channelId = await this.getReplyChannel(userId);
      const channel = await this.client.channels.fetch(channelId);
      if (!channel || !channel.isTextBased()) throw new Error('Invalid DM channel');

      const attachment = new AttachmentBuilder(buffer, { name: filename });
      await (channel as any).send({ content: caption || undefined, files: [attachment] });
    });
  }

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
        sendChannelError('discord', 'SEND_FAILED');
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

function splitDiscordMessage(text: string, maxLength: number): string[] {
  const chunks: string[] = [];
  let remaining = text;

  while (remaining.length > maxLength) {
    let splitAt = remaining.lastIndexOf('\n\n', maxLength);
    if (splitAt < 0) splitAt = remaining.lastIndexOf('\n', maxLength);
    if (splitAt < 0) splitAt = remaining.lastIndexOf(' ', maxLength);
    if (splitAt < 0) splitAt = maxLength;

    chunks.push(remaining.slice(0, splitAt));
    remaining = remaining.slice(splitAt).trimStart();
  }

  if (remaining) chunks.push(remaining);
  return chunks;
}
