// channels/types.ts
// Shared interfaces for the messaging channel system (WhatsApp, Telegram, etc.)

export type ChannelType = 'whatsapp' | 'telegram' | 'discord';

export type UserStatus = 'pending' | 'approved' | 'blocked';

/**
 * Normalized message from any messaging platform
 */
export interface ChannelMessage {
  channelType: ChannelType;
  channelUserId: string;       // Platform-specific user ID (e.g. WhatsApp JID)
  displayName: string;         // User's display name on the platform
  text: string;                // Message text content
  isCommand: boolean;          // Whether message starts with a slash command
  rawMessageId: string;        // Platform's native message ID (for dedup)
  timestamp: number;
  fileAttachment?: {
    buffer: Buffer;
    mimetype: string;
    filename: string;
  };
}

/**
 * Channel user record stored in the pairing store
 */
export interface ChannelUser {
  channelType: ChannelType;
  channelUserId: string;
  displayName: string;
  status: UserStatus;
  cruxSessionId: string | null;
  cruxUserId: string | null;
  createdAt: number;
  lastMessageAt: number;
}

/**
 * On-disk JSON format for the pairing store
 */
export interface PairingStoreData {
  users: Record<string, ChannelUser>;  // key: `${channelType}:${channelUserId}`
}

/**
 * Maps a session ID to the channel user that owns it.
 * Stored in globalState.channelSessions for fast lookup in onSessionIdle.
 */
export interface ChannelSessionBinding {
  channelType: ChannelType;
  channelUserId: string;
  adapterKey: string;  // key to look up the adapter
}

/**
 * A menu item for interactive list messages (WhatsApp sections)
 */
export interface MenuItem {
  id: string;
  title: string;
  description?: string;
}

/**
 * Parsed slash command from user input
 */
export interface ParsedCommand {
  command: string;      // e.g. 'help', 'status', 'mcp'
  subcommand: string;   // e.g. 'list' (for /mcp list)
  args: string;         // remaining arguments
  raw: string;          // original text
}

/**
 * Common interface that all channel adapters must implement
 */
export interface ChannelAdapter {
  channelType: ChannelType;

  /** Initialize the adapter (connect to platform) */
  initialize(): Promise<void>;

  /** Clean shutdown */
  shutdown(): Promise<void>;

  /** Send a text message to a user */
  sendTextMessage(userId: string, text: string): Promise<void>;

  /** Send a text message and return the platform message ID (for later editing) */
  sendAndTrackMessage?(userId: string, text: string): Promise<string | null>;

  /** Edit an existing message by platform message ID */
  editMessage?(userId: string, messageId: string, newText: string): Promise<void>;

  /** Show typing/composing indicator */
  sendTypingIndicator(userId: string): Promise<void>;

  /** Send an interactive list/menu message */
  sendMenu(userId: string, title: string, body: string, buttonText: string, items: MenuItem[]): Promise<void>;

  /** Send a file (image, document, etc.) to a user */
  sendFile(userId: string, buffer: Buffer, mimetype: string, filename: string, caption?: string): Promise<void>;

  /** Callback set by the channel router when a new message arrives */
  onMessage: ((msg: ChannelMessage) => void) | null;

  /** Callback set by the channel router when a button/menu item is pressed */
  onButtonPress: ((userId: string, buttonId: string) => void) | null;

  /** Whether the adapter is currently connected */
  isConnected(): boolean;
}
