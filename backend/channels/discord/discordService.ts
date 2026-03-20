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
import type { ChannelAdapter, ChannelMessage, ChannelType, MenuItem } from '../types.js';
import { sendSSE } from '../../services/sse.js';
import { sendChannelError } from '../errors/channelErrors.js';
import { saveDiscordConfig, type DiscordConfig } from './discordConfig.js';
import { FRONTEND_URL } from '../../config.js';
import { ensureApprovedUser } from '../pairingStore.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('DISCORD');

interface SendQueueEntry {
  fn: () => Promise<void>;
  resolve: () => void;
  reject: (err: unknown) => void;
}

export class DiscordService implements ChannelAdapter {
  channelType: ChannelType = 'discord';

  onMessage: ((msg: ChannelMessage) => void) | null = null;
  onButtonPress: ((userId: string, buttonId: string) => void) | null = null;

  private client: Client;
  private botToken: string;
  private connected = false;
  private botUsername = '';
  private botId = '';

  // Channel ID → user DM channel mapping for sending messages
  private dmChannels = new Map<string, string>();

  private sendQueues = new Map<string, SendQueueEntry[]>();
  private sendQueueActive = new Map<string, boolean>();

  constructor(botToken: string) {
    if (!botToken) {
      throw new Error('DISCORD_BOT_TOKEN is required. Get it from the Discord Developer Portal.');
    }
    this.botToken = botToken;
    this.client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.DirectMessages,
        GatewayIntentBits.MessageContent,
      ],
      partials: [Partials.Channel, Partials.Message],
    });
  }

  isConnected(): boolean {
    return this.connected;
  }

  getBotUsername(): string {
    return this.botUsername;
  }

  async initialize(): Promise<void> {
    this.setupEventHandlers();

    // Wait for the client to be ready, then login
    const readyPromise = new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Discord client ready timeout')), 30000);
      this.client.once(Events.ClientReady, () => {
        clearTimeout(timeout);
        resolve();
      });
    });

    try {
      await this.client.login(this.botToken);
    } catch (err) {
      log.error('Login failed:', err);
      sendChannelError('discord', 'INIT_FAILED');
      throw err;
    }

    await readyPromise;

    const user = this.client.user!;
    this.botUsername = user.username;
    this.botId = user.id;
    this.connected = true;

    const config: DiscordConfig = {
      botToken: this.botToken,
      botUsername: this.botUsername,
      botId: this.botId,
    };
    saveDiscordConfig(config);

    log.info(`Bot started: ${this.botUsername} (${this.botId})`);
    sendSSE('discord_status', { status: 'connected', botUsername: this.botUsername });
  }

  private setupEventHandlers(): void {
    this.client.on(Events.MessageCreate, async (message: Message) => {
      // Ignore own messages and other bots
      if (message.author.bot) return;
      if (!this.onMessage) return;

      const userId = message.author.id;
      const displayName = message.author.globalName || message.author.username;
      const isDM = !message.guild;

      // Only process DMs — guild messages are ignored unless the bot is mentioned
      if (!isDM) {
        const mentioned = message.mentions.has(this.client.user!);
        if (!mentioned) return;
      }

      // Cache the channel for sending replies (DM or guild channel)
      this.dmChannels.set(userId, message.channel.id);

      // Auto-approve Discord users (similar to WhatsApp QR flow)
      ensureApprovedUser('discord', userId, displayName, null);

      // Strip bot mention from guild messages
      let text = message.content;
      if (!isDM && this.client.user) {
        text = text.replace(new RegExp(`<@!?${this.client.user.id}>`, 'g'), '').trim();
      }

      // Handle file attachments
      if (message.attachments.size > 0) {
        const attachment = message.attachments.first()!;
        try {
          const { data } = await axios.get(attachment.url, { responseType: 'arraybuffer' });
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
          };

          this.onMessage(channelMsg);
          return;
        } catch (err) {
          log.error('Failed to download attachment:', err);
          sendChannelError('discord', 'MEDIA_DOWNLOAD_FAILED');
        }
      }

      if (!text.trim()) return;

      const channelMsg: ChannelMessage = {
        channelType: 'discord',
        channelUserId: userId,
        displayName,
        text,
        isCommand: text.startsWith('/'),
        rawMessageId: message.id,
        timestamp: message.createdTimestamp,
      };

      log.debug(
        `Message from ${displayName} (${userId}): ${text.substring(0, 50)}${text.length > 50 ? '...' : ''}`,
      );
      this.onMessage(channelMsg);
    });

    // Handle button interactions
    this.client.on(Events.InteractionCreate, async (interaction: Interaction) => {
      if (!interaction.isButton()) return;
      if (!this.onButtonPress) return;

      const userId = interaction.user.id;
      const buttonId = interaction.customId;

      // Acknowledge the interaction
      try {
        await interaction.deferUpdate();
      } catch { /* ignore */ }

      this.onButtonPress(userId, buttonId);
    });

    // Handle disconnection
    this.client.on(Events.ShardDisconnect, () => {
      log.warn('Bot disconnected');
      this.connected = false;
      sendSSE('discord_status', { status: 'disconnected' });
    });

    // Handle reconnection
    this.client.on(Events.ShardResume, () => {
      log.info('Bot reconnected');
      this.connected = true;
      sendSSE('discord_status', { status: 'connected', botUsername: this.botUsername });
    });

    this.client.on(Events.Error, (err) => {
      log.error('Client error:', err.message);
      sendChannelError('discord', 'BOT_POLLING_ERROR');
    });
  }

  async shutdown(): Promise<void> {
    log.info('Shutting down bot...');
    try {
      this.client.destroy();
    } catch { /* ignore */ }
    this.connected = false;
    sendSSE('discord_status', { status: 'disconnected' });
  }

  private async getReplyChannel(userId: string): Promise<string> {
    // Return cached channel (guild channel or DM from last message)
    const cached = this.dmChannels.get(userId);
    if (cached) return cached;

    // Fallback: create DM channel
    const user = await this.client.users.fetch(userId);
    const dm = await user.createDM();
    this.dmChannels.set(userId, dm.id);
    return dm.id;
  }

  async sendTextMessage(userId: string, text: string): Promise<void> {
    if (!this.connected) throw new Error('Discord bot not connected');

    await this.enqueueSend(userId, async () => {
      const channelId = await this.getReplyChannel(userId);
      const channel = await this.client.channels.fetch(channelId);
      if (!channel || !channel.isTextBased()) throw new Error('Invalid DM channel');

      // Discord has a 2000 char limit per message
      if (text.length <= 2000) {
        await (channel as any).send(text);
      } else {
        // Split into chunks
        const chunks = splitDiscordMessage(text, 2000);
        for (const chunk of chunks) {
          await (channel as any).send(chunk);
        }
      }
    });
  }

  async sendTypingIndicator(userId: string): Promise<void> {
    if (!this.connected) return;
    try {
      const channelId = await this.getReplyChannel(userId);
      const channel = await this.client.channels.fetch(channelId);
      if (channel && channel.isTextBased()) {
        await (channel as any).sendTyping();
      }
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
    if (!this.connected) throw new Error('Discord bot not connected');

    await this.enqueueSend(userId, async () => {
      const channelId = await this.getReplyChannel(userId);
      const channel = await this.client.channels.fetch(channelId);
      if (!channel || !channel.isTextBased()) throw new Error('Invalid DM channel');

      // Build button rows (max 5 buttons per row, max 5 rows)
      const rows: ActionRowBuilder<ButtonBuilder>[] = [];
      for (let i = 0; i < items.length && rows.length < 5; i += 5) {
        const row = new ActionRowBuilder<ButtonBuilder>();
        const slice = items.slice(i, i + 5);
        for (const item of slice) {
          row.addComponents(
            new ButtonBuilder()
              .setCustomId(item.id)
              .setLabel(item.title.substring(0, 80))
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

      await (channel as any).send({
        content: caption || undefined,
        files: [attachment],
      });
    });
  }

  // -- Rate-limiting send queue (1 msg/sec/chat) --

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
        await new Promise((r) => setTimeout(r, 1000));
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
