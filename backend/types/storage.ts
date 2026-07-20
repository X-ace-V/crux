// types/storage.ts
// Shared type definitions for the storage layer (SQLite sessions, messages, links)

// ── Message Part Types ──

export interface StoredReasoningPart {
  id: string;
  type: 'reasoning';
  text: string;
  timestamp: number;
  order: number;
}

export interface StoredTextPart {
  id: string;
  type: 'text';
  text: string;
  timestamp: number;
  order: number;
}

export interface StoredToolCallPart {
  id: string;
  type: 'tool';
  tool: string;
  status: string;
  displayType: string;
  title?: string;
  input: Record<string, any>;
  output: Record<string, any>;
  parsedData?: Record<string, any>;
  timestamp: number;
  order: number;
}

export interface StoredFileDiffPart {
  id: string;
  type: 'file_diff';
  path: string;
  operation: 'created' | 'modified' | 'deleted';
  summary: { added: number; removed: number };
  hunks: any[];
  raw?: string;
  timestamp: number;
  order: number;
}

export type StoredMessagePart =
  | StoredReasoningPart
  | StoredTextPart
  | StoredToolCallPart
  | StoredFileDiffPart;

// ── Core Message Types ──

export interface ToolCall {
  id: string;
  tool: string;
  status: string;
  displayType: string;
  title?: string;
  input: Record<string, any>;
  output: Record<string, any>;
  parsedData?: Record<string, any>;
  timestamp: number;
}

export interface FileDiff {
  id: string;
  path: string;
  operation: 'created' | 'modified' | 'deleted';
  summary: { added: number; removed: number };
  hunks: any[];
  raw?: string;
  timestamp: number;
}

export type MessageStatus = 'complete' | 'interrupted';

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  timestamp: string;
  content?: string;
  images?: (string | { id: string; name?: string })[];
  finalText?: string;
  finalReasoning?: string;
  parts?: StoredMessagePart[];
  toolCalls?: ToolCall[];
  fileDiffs?: FileDiff[];
  // Assistant messages whose OpenCode server crashed mid-stream are marked
  // 'interrupted' so the UI renders a "response interrupted" footer instead
  // of showing an empty/half bubble that looks like a live typing indicator.
  status?: MessageStatus;
}

export interface ChatSession {
  id: string;
  userId: string | null;
  title: string | null;
  mode: 'sandbox' | 'opencode';
  folderPath: string | null;
  sandboxPath: string | null;
  opencodeSessionId: string | null;
  opencodeProjectId: string | null;
  // Remote channel this session was started from; NULL for app-created sessions.
  // Immutable origin — not the channel of the latest message.
  originChannel: 'whatsapp' | 'telegram' | 'discord' | 'email' | null;
  // Where the session executes: 'local' (this device) or 'cloud' (paired VPS).
  // Immutable; chosen when the chat's first message is sent.
  runtime: 'local' | 'cloud';
  // Last provider/model this chat used, so resuming it restores that choice
  // instead of the account default. NULL until the session resolves one.
  provider?: string | null;
  model?: string | null;
  // Cumulative USD cost across the whole session (all turns incl. compaction).
  // Durable + monotonic — never reset by context compaction.
  cost?: number;
  createdAt: string;
  updatedAt: string;
  messages: Message[];
}

// ── Channel Link Types ──

export interface TelegramLink {
  linkToken: string;
  userId: string | null;
  telegramUserId: string | null;
  telegramDisplayName: string | null;
  status: 'pending' | 'pending_auth' | 'linked';
  createdAt: string;
  linkedAt: string | null;
}

export interface DiscordLink {
  id: string;
  discordUserId: string;
  displayName: string | null;
  cruxUserId: string | null;
  status: string;
  createdAt: string;
}
