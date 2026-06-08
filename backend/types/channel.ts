// types/channel.ts
// Shared type definitions for the messaging channel system (WhatsApp, Telegram, Discord)

// ── Core Channel Types ──

export type ChannelType = 'whatsapp' | 'telegram' | 'discord' | 'email';

export type UserStatus = 'pending' | 'approved' | 'blocked';

export interface ChannelMessage {
  channelType: ChannelType;
  channelUserId: string;       // Platform-specific user ID (e.g. WhatsApp JID)
  displayName: string;         // User's display name on the platform
  text: string;
  isCommand: boolean;          // Whether message starts with a slash command
  rawMessageId: string;        // Platform's native message ID (for dedup)
  timestamp: number;
  fileAttachment?: {
    buffer: Buffer;
    mimetype: string;
    filename: string;
  };
  // Set by the adapter that received the message — identifies which Crux
  // user owns the bot/phone the message arrived at. Required so the pipeline
  // can route to the right user when multiple users each have their own bot.
  ownerCruxUserId?: string;
}

export interface ChannelUser {
  channelType: ChannelType;
  channelUserId: string;
  displayName: string;
  status: UserStatus;
  cruxSessionId: string | null;
  cruxUserId: string | null;
  createdAt: number;
  lastMessageAt: number;
  // Sticky device routing (hosted runtime only — local SQLite rows never
  // carry this; routing is already decided by the time a message crosses the
  // bridge). Mirrors ChannelLink.pinnedDevice in Postgres.
  pinnedDevice?: 'desktop' | 'cloud' | null;
}

export interface PairingStoreData {
  users: Record<string, ChannelUser>;
}

// Stored in globalState.channelSessions — looked up by onSessionIdle to route responses back
export interface ChannelSessionBinding {
  channelType: ChannelType;
  channelUserId: string;
  adapterKey: string;  // key used to look up the adapter in channelRouter
  ownerCruxUserId: string;  // Crux user that owns the bot/phone - used to find the right adapter
}

export interface MenuItem {
  id: string;
  title: string;
  description?: string;
}

export interface ParsedCommand {
  command: string;      // e.g. 'help', 'status', 'mcp'
  subcommand: string;   // e.g. 'list' (for /mcp list)
  args: string;         // remaining arguments
  raw: string;          // original text
}

// Every channel (WhatsApp, Telegram, Discord) implements this to plug into the router
export interface ChannelAdapter {
  channelType: ChannelType;
  // Crux user that owns this bot/phone — every adapter instance belongs to one
  // user. For LOCAL-runtime RemoteChannelAdapter (which is a single proxy for
  // the one local user), this is the LOCAL_OWNER sentinel.
  ownerCruxUserId: string;

  initialize(): Promise<void>;
  shutdown(): Promise<void>;
  sendTextMessage(userId: string, text: string): Promise<void>;
  // Returns platform message ID for later in-place editing (used by channelProgress streaming)
  sendAndTrackMessage?(userId: string, text: string): Promise<string | null>;
  editMessage?(userId: string, messageId: string, newText: string): Promise<void>;
  sendTypingIndicator(userId: string): Promise<void>;
  sendMenu(userId: string, title: string, body: string, buttonText: string, items: MenuItem[]): Promise<void>;
  sendFile(userId: string, buffer: Buffer, mimetype: string, filename: string, caption?: string): Promise<void>;
  // Set by channelRouter.registerAdapter — not by the adapter itself
  onMessage: ((msg: ChannelMessage) => void) | null;
  onButtonPress: ((userId: string, buttonId: string) => void) | null;
  isConnected(): boolean;
}

// ── Error Types ──

export type ChannelErrorCode =
  | 'CONNECTION_LOST'
  | 'LOGGED_OUT'
  | 'AUTH_FAILED'
  | 'QR_TIMEOUT'
  | 'MAX_RECONNECT'
  | 'SEND_FAILED'
  | 'MEDIA_DOWNLOAD_FAILED'
  | 'MEDIA_TOO_LARGE'
  | 'UNSUPPORTED_MEDIA'
  | 'RATE_LIMITED'
  | 'SESSION_FAILED'
  | 'BOT_POLLING_ERROR'
  | 'INIT_FAILED'
  | 'SESSION_REPLACED';

export interface ChannelErrorPayload {
  code: ChannelErrorCode;
  channel: ChannelType;
  message: string;
  recoverable: boolean;
}

// ── Platform Config Types ──

export interface TelegramConfig {
  botToken: string;
  botUsername: string;
}

export interface DiscordConfig {
  botToken: string;
  botUsername: string;
  botId: string;
}
