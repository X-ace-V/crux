// channels/discord/discordService.ts
// The user's own Discord bot, run locally over the gateway. Only direct messages
// from the paired Discord user reach the agent; servers (guilds) are ignored.

import {
  Client,
  GatewayIntentBits,
  Partials,
  AttachmentBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType as DiscordChannelType,
  Events,
  DefaultWebSocketManagerOptions,
} from 'discord.js';
import type { Message, Interaction } from 'discord.js';
import axios from 'axios';
import type { ChannelAdapter, ChannelMessage, ChannelType, MenuItem } from '../../types/channel.js';
import { sendChannelError } from '../errors/channelErrors.js';
import { parsePairCommand, redeemPairingCode } from '../channelPairing.js';
import { createLogger, errMsg } from '../../utils/logger.js';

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

// Gateway close codes that mean "fix the setup", not "retry".
export const CLOSE_AUTH_FAILED = 4004;
export const CLOSE_DISALLOWED_INTENTS = 4014;

export const NOT_PAIRED_REPLY = 'This bot is not paired with you. To pair, open Crux > Settings > Remote > Discord, get a pairing code and send /pair <code> here.';

interface SendQueueEntry {
  fn: () => Promise<void>;
  resolve: () => void;
  reject: (err: unknown) => void;
}

export interface DiscordServiceOptions {
  // Discord user id of the paired owner; only their DMs reach the agent.
  pairedUserId?: string;
  onPaired?: (discordUserId: string, displayName: string, handle: string) => void;
  onStatus?: (status: 'connected' | 'error', error?: string) => void;
  // Tests point REST (and through /gateway/bot, the gateway) at a fake on loopback.
  restApi?: string;
  // Tests shorten the wait for READY.
  readyTimeoutMs?: number;
}

/** Login failure carrying the gateway close code (or discord.js error code). */
export class DiscordLoginError extends Error {
  constructor(readonly code: number | string) {
    super(`Discord login failed (${code})`);
  }
}

export class DiscordService implements ChannelAdapter {
  channelType: ChannelType = 'discord';
  readonly ownerCruxUserId: string;

  onMessage: ((msg: ChannelMessage) => void) | null = null;
  onButtonPress: ((userId: string, buttonId: string) => void) | null = null;

  private client: Client;
  private botToken: string;
  private connected = false;
  // Each connect attempt is its own DiscordService (the manager makes a new one), so
  // this flag is the attempt's generation: once set, nothing it receives is handled.
  private stopped = false;
  // True after the bot has reached a healthy state at least once. Gates
  // transient client-error toasts so startup hiccups don't surface to users
  // before the bot has even finished its first successful login.
  private hasConnectedSuccessfully = false;
  private botUsername = '';
  private botId = '';
  private pairedUserId: string;
  private options: DiscordServiceOptions;
  private dmChannels = new Map<string, string>();

  private sendQueues = new Map<string, SendQueueEntry[]>();
  private sendQueueActive = new Map<string, boolean>();

  // Queued during disconnect — drained on ShardResume
  private pendingRetry: Array<{ userId: string; text: string }> = [];

  constructor(botToken: string, ownerCruxUserId: string, options: DiscordServiceOptions = {}) {
    if (!botToken) throw new Error('Discord bot token is required (create a bot in the Discord Developer Portal).');
    this.botToken = botToken;
    this.ownerCruxUserId = ownerCruxUserId;
    this.pairedUserId = options.pairedUserId ?? '';
    this.options = options;
    this.client = new Client({
      // No Guilds intent: the bot only listens to DMs.
      intents: [GatewayIntentBits.DirectMessages, GatewayIntentBits.MessageContent],
      // DM channels arrive uncached; partials let discord.js emit them.
      partials: [Partials.Channel, Partials.Message, Partials.User],
      ...(options.restApi ? { rest: { api: options.restApi } } : {}),
      ws: {
        // A stopped attempt never logs in: its identify is held (no session, no events)
        // and the client destroyed; the socket's close aborts the hold quietly.
        buildIdentifyThrottler: async (manager) => {
          const inner = await DefaultWebSocketManagerOptions.buildIdentifyThrottler(manager);
          return {
            waitForIdentify: (shardId: number, signal: AbortSignal) => {
              if (!this.stopped) return inner.waitForIdentify(shardId, signal);
              const held = new Promise<void>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
              void this.kill();
              return held;
            },
          };
        },
      },
    });
  }

  isAuthorizedSender(discordUserId: string): boolean {
    return !!this.pairedUserId && discordUserId === this.pairedUserId;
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

  /** Resolves once the gateway is ready; a bad token or missing intent rejects with DiscordLoginError. */
  async initialize(): Promise<void> {
    this.setupEventHandlers();
    // A timed-out attempt's login() keeps going: if it still reaches READY, end it there.
    this.client.on(Events.ClientReady, () => { if (this.stopped) void this.kill(); });

    let timer: ReturnType<typeof setTimeout> | undefined;
    let onClose: ((ev: { code: number }) => void) | undefined;
    const ready = new Promise<void>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Discord did not answer in time')), this.options.readyTimeoutMs ?? READY_TIMEOUT_MS);
      this.client.once(Events.ClientReady, () => resolve());
      // discord.js emits ShardDisconnect only for unrecoverable close codes (bad token, intents).
      onClose = (ev) => reject(new DiscordLoginError(ev.code));
      this.client.once(Events.ShardDisconnect, onClose);
    });
    ready.catch(() => {}); // observed below; avoid an unhandled rejection if login throws first

    let login: Promise<unknown> | undefined;
    try {
      login = this.client.login(this.botToken).catch((err) => {
        throw new DiscordLoginError((err as { code?: string }).code ?? errMsg(err));
      });
      // login() can stay pending after the gateway closes, so race both.
      await Promise.race([login.then(() => ready), ready]);
    } catch (err) {
      this.stopped = true; // see shutdown(): destroyed at the next safe point
      login?.then(() => this.kill(), () => this.kill());
      throw err;
    } finally {
      clearTimeout(timer);
      if (onClose) this.client.off(Events.ShardDisconnect, onClose);
    }

    if (this.stopped) throw new Error('Discord connect was cancelled');
    const user = this.client.user!;
    this.botUsername = user.username;
    this.botId = user.id;
    this.connected = true;
    this.hasConnectedSuccessfully = true;
    log.info(`Bot started: ${this.botUsername}`);
    this.options.onStatus?.('connected');
  }

  /** The gate in front of everything: DMs only, pairing handled here, else only the paired user. */
  private async handleMessage(message: Message): Promise<void> {
    if (this.stopped || message.author.bot) return;
    if (message.channel.type !== DiscordChannelType.DM) return; // servers ignored, no reply
    const userId = message.author.id;
    const displayName = message.author.globalName || message.author.username;
    const text = message.content.trim();

    const code = parsePairCommand(text);
    if (code !== null) {
      await this.handlePairAttempt(message, userId, displayName, code);
      return;
    }
    if (!this.isAuthorizedSender(userId)) {
      log.debug('Dropped a DM from an unpaired user');
      await message.reply(NOT_PAIRED_REPLY).catch(() => {});
      return;
    }
    if (!this.onMessage) return;

    this.dmChannels.set(userId, message.channel.id);

    if (message.attachments.size > 0) {
      const attachment = message.attachments.first()!;
      try {
        const { data } = await axios.get(attachment.url, { responseType: 'arraybuffer', timeout: 30000, maxContentLength: 50 * 1024 * 1024 });
        this.onMessage({
          channelType: 'discord',
          channelUserId: userId,
          displayName,
          text: text || attachment.name || '',
          isCommand: false,
          rawMessageId: message.id,
          timestamp: message.createdTimestamp,
          fileAttachment: {
            buffer: Buffer.from(data),
            mimetype: attachment.contentType || 'application/octet-stream',
            filename: attachment.name || 'attachment',
          },
          ownerCruxUserId: this.ownerCruxUserId,
        });
        return;
      } catch (err) {
        log.error('Failed to download attachment:', err);
        sendChannelError('discord', 'MEDIA_DOWNLOAD_FAILED');
      }
    }

    if (!text) return;
    log.debug(`Message received (len=${text.length})`);
    this.onMessage({
      channelType: 'discord',
      channelUserId: userId,
      displayName,
      text,
      isCommand: text.startsWith('/'),
      rawMessageId: message.id,
      timestamp: message.createdTimestamp,
      ownerCruxUserId: this.ownerCruxUserId,
    });
  }

  private async handlePairAttempt(message: Message, senderId: string, displayName: string, code: string): Promise<void> {
    const result = redeemPairingCode('discord', senderId, code);
    let reply: string;
    if (result === 'paired') {
      // Persist first: if that throws, the sender is not authorized either.
      this.options.onPaired?.(senderId, displayName, `@${message.author.username}`);
      this.pairedUserId = senderId;
      this.dmChannels.set(senderId, message.channel.id);
      log.info('Paired a Discord user');
      reply = 'Paired with Crux. Messages you send here now go to your Crux agent.';
    } else if (result === 'rate_limited') {
      reply = 'Too many pairing attempts. Wait a few minutes and try again.';
    } else {
      reply = 'That pairing code is wrong or expired. Get a new one in Crux > Settings > Remote > Discord.';
    }
    await message.reply(reply).catch((err: unknown) => log.warn(`pairing reply failed: ${errMsg(err)}`));
  }

  private setupEventHandlers(): void {
    this.client.on(Events.MessageCreate, (message: Message) => {
        this.handleMessage(message).catch((err) => log.error('Message handler failed:', err));
    });

    this.client.on(Events.InteractionCreate, async (interaction: Interaction) => {
      if (this.stopped || !interaction.isButton() || interaction.inGuild()) return;
      if (!this.isAuthorizedSender(interaction.user.id) || !this.onButtonPress) return;
      try {
        await interaction.deferUpdate();
      } catch { /* ignore */ }
      this.onButtonPress(interaction.user.id, interaction.customId);
    });

    this.client.on(Events.ShardDisconnect, (ev) => {
      if (this.stopped || !this.hasConnectedSuccessfully) return; // initialize() reports it
      log.warn(`Bot disconnected (${ev.code})`);
      this.connected = false;
      this.options.onStatus?.('error', `Discord closed the connection (${ev.code})`);
    });

    this.client.on(Events.ShardResume, () => {
      if (this.stopped) return;
      log.info('Bot reconnected');
      this.connected = true;
      this.options.onStatus?.('connected');

      if (this.pendingRetry.length > 0) {
        log.info(`Draining ${this.pendingRetry.length} pending messages after reconnect`);
        const pending = [...this.pendingRetry];
        this.pendingRetry = [];
        for (const { userId, text } of pending) {
          this.sendTextMessage(userId, text).catch(err => {
            log.error('Failed to send retry message:', err);
          });
        }
      }
    });

    this.client.on(Events.Error, (err) => {
      if (this.stopped) return;
      log.error('Client error:', err.message);
      // Suppress transient errors before the bot has been healthy at least
      // once — startup hiccups would otherwise toast users immediately.
      if (this.hasConnectedSuccessfully) {
        sendChannelError('discord', 'BOT_POLLING_ERROR');
      }
    });
  }

  // Before READY, a destroy() can't stop this attempt: during /gateway/bot it is skipped
  // and the socket opens anyway, and while the shard waits for HELLO or READY @discordjs/ws
  // treats the abort as a failure and reconnects on an orphaned shard. So a pending
  // attempt is only marked stopped; it is destroyed at the next safe point: READY, its
  // (held) identify, or login() settling. Never waits more than a few seconds.
  async shutdown(): Promise<void> {
    log.info('Shutting down bot...');
    this.stopped = true;
    if (this.connected || this.client.isReady()) await this.kill();
  }

  private killed = false;
  private kill(): Promise<void> {
    this.stopped = true;
    this.connected = false;
    if (this.killed) return Promise.resolve();
    this.killed = true;
    return Promise.race([
      this.client.destroy().catch(() => {}),
      new Promise<void>((r) => setTimeout(r, 3_000).unref()),
    ]);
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
