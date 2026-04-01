// types/cowork.ts

// --- Channel Error Types ---
export type ChannelErrorCode =
  | 'CONNECTION_LOST'
  | 'LOGGED_OUT'
  | 'AUTH_FAILED'
  | 'QR_TIMEOUT'
  | 'MAX_RECONNECT'
  | 'SEND_FAILED'
  | 'MEDIA_DOWNLOAD_FAILED'
  | 'RATE_LIMITED'
  | 'SESSION_FAILED'
  | 'BOT_POLLING_ERROR'
  | 'INIT_FAILED';

export interface ChannelErrorPayload {
  code: ChannelErrorCode;
  channel: 'whatsapp' | 'telegram';
  message: string;
  recoverable: boolean;
}

// --- Tool Status & Display Types ---
export type ToolStatus = 'pending' | 'running' | 'completed' | 'error';
export type DisplayType = 'terminal' | 'file' | 'diff' | 'list' | 'search' | 'web' | 'todo' | 'mcp_app' | 'raw' | 'default';

// --- Tool Event (from SSE) ---
export interface ToolEvent {
  id: string;
  messageId: string;
  callId?: string;
  tool: string;
  status: ToolStatus;
  displayType: DisplayType;
  title?: string;
  data: Record<string, any>;
  timestamp: number;
}

// --- Diff Types ---
export type DiffLineType = 'added' | 'removed' | 'context';
export type Operation = 'created' | 'modified' | 'deleted';

export interface DiffLine {
  type: DiffLineType;
  content: string;
}

export interface DiffHunk {
  oldStart: number;
  newStart: number;
  lines: DiffLine[];
}

export interface DiffSummary {
  added: number;
  removed: number;
}

export interface FileDiff {
  id: string;
  path: string;
  operation: Operation;
  summary: DiffSummary;
  hunks: DiffHunk[];
  raw?: string;
  timestamp: number;
}

// --- SSE Event Types ---
export interface SSEAgentStreamEvent {
  id: string;
  messageId?: string;
  sessionId?: string;
  text: string;
  delta?: string;
  isNew?: boolean;
  isFinal?: boolean;
  contentType?: string;
  streamStatus?: string;
  thinkingComplete?: boolean;
}

export interface SSEAgentToolEvent {
  id: string;
  messageId: string;
  sessionId?: string;
  callId?: string;
  tool: string;
  status: ToolStatus;
  displayType: DisplayType;
  title?: string;
  data: Record<string, any>;
}

export interface SSEFileChangeEvent {
  path: string;
  sessionId?: string;
  raw?: string;
  operation?: Operation;
  summary?: DiffSummary;
  hunks?: DiffHunk[];
}

export interface SSEMessageCompleteEvent {
  id: string;
  sessionId?: string;
  role?: string;
  cost?: number;
  tokens?: number;
  finish?: string;
}

export interface SSEAgentSwitchEvent {
  agentName: string;
  messageId: string;
  sessionId: string;
}

export interface SSEAgentSubtaskEvent {
  agentName: string;
  description: string;
  messageId: string;
  sessionId: string;
}

export interface SSESessionStatusEvent {
  status: any;
}

export interface SSESystemEvent {
  message: string;
}

export interface SSEErrorEvent {
  message: string;
  code?: string;
  sessionId?: string;
  provider?: string;
  model?: string;
}

// --- Cowork Session State ---
export interface CoworkSession {
  sessionId: string | null;
  folderPath: string | null;
  folderName: string | null;
  isConnected: boolean;
  isInitializing: boolean;
  error: string | null;
}

// --- Cowork Agent State ---
export interface CoworkAgentState {
  isWorking: boolean;
  currentMessageId: string | null;
  streamingText: string;
}

// --- API Types ---
export interface InitRequest {
  folderPath: string;
  sessionId: string;
  provider?: string;
}

export interface InitResponse {
  success: boolean;
  sessionId: string;
  error?: string;
}

export interface ChatRequest {
  message: string;
  sessionId: string;
  agent?: 'build' | 'plan';
  model?: string;
  provider?: string;
  images?: ChatImage[];
  mcpId?: string;
  imageModel?: string;
}

export interface ChatResponse {
  status: string;
  error?: string;
}

export interface ChatSessionSummary {
  id: string;
  title: string | null;
  mode: 'sandbox' | 'opencode';
  folderPath: string | null;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  firstMessage?: string | null;
  isActive?: boolean;
}

export interface StoredMessage {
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
}

export interface StoredMessagePart {
  id: string;
  type: 'reasoning' | 'text' | 'tool' | 'file_diff';
  timestamp: number;
  order: number;
  // Type-specific fields
  text?: string;
  tool?: string;
  status?: string;
  displayType?: string;
  title?: string;
  input?: Record<string, any>;
  output?: Record<string, any>;
  path?: string;
  operation?: 'created' | 'modified' | 'deleted';
  summary?: { added: number; removed: number };
  hunks?: any[];
  raw?: string;
}

export interface ToolCall {
  id: string;
  tool: string;
  status: string;
  displayType: string;
  title?: string;
  input: Record<string, any>;
  output: Record<string, any>;
  timestamp: number;
}

export interface ChatSessionFull {
  id: string;
  title: string | null;
  mode: 'sandbox' | 'opencode';
  folderPath: string | null;
  isSandbox?: boolean;
  createdAt: string;
  updatedAt: string;
  messages: StoredMessage[];
}

// --- SSE Session Updated Event ---

export interface SSESessionUpdatedEvent {
  sessionId: string;
  title: string;
}

// --- Image Upload Types ---

export interface UploadResponse {
  success: boolean;
  id: string;
  filename: string;
  originalName: string;
  mimeType: string;
  path: string;
  size: number;
  isImage?: boolean;
  sandboxFilePath?: string | null;
}

export interface ChatImage {
  id: string;
  name?: string;
}

export interface ResumeResponse {
  success: boolean;
  sessionId: string;
  mode: 'sandbox' | 'opencode';
  folderPath?: string;
  message: string;
}

export interface ConnectorStatus {
  id: string;
  name: string;
  connected: boolean;
  connectedAt?: string;
  accountEmail?: string;
}

// MCP info for plus menu (from /api/mcp/available)
export interface MCPInfo {
  id: string;
  name: string;
  connected: boolean;
  requiresExtension?: boolean;
  setupInstructions?: string;
  isCustom?: boolean;
  available?: boolean;
}

// MCP full info (from /api/mcp/all)
export type MCPAuthType = 'custom_oauth' | 'oauth' | 'api_key' | 'mcp_url' | 'none';

export interface MCPFullInfo {
  id: string;
  name: string;
  connected: boolean;
  authType: MCPAuthType;
  enabled: boolean;
  requiresExtension?: boolean;
  setupInstructions?: string;
  isCustom?: boolean;
}

// Custom MCP config (from /api/mcp/custom)
export interface CustomMCPConfig {
  id: string;
  name: string;
  url?: string;
  type: 'remote' | 'local';
  authType: MCPAuthType;
  clientId?: string;
  clientSecret?: string;
  command?: string[];
  args?: string[];
  env?: Record<string, string>;
  isCustom: true;
  addedAt: string;
}

// Custom MCP add request
export interface AddCustomMCPRequest {
  name: string;
  url?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  clientId?: string;
  clientSecret?: string;
}

// Custom MCP update request
export interface UpdateCustomMCPRequest {
  name?: string;
  url?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  clientId?: string;
  clientSecret?: string;
}

// MCP auth URL response (from /api/mcp/:id/auth-url)
export interface MCPAuthUrlResponse {
  success: boolean;
  url?: string;
  authType: MCPAuthType;
  error?: string;
}

// MCP status (from /api/mcp/status)
export interface MCPStatusItem {
  connected: boolean;
  tools: number;
}

export interface MCPStatusResponse {
  status: Record<string, MCPStatusItem>;
}

// --- Model Selection Types ---

export interface SelectedModel {
  providerId: string;
  modelName: string;
}

export interface ProviderStatus {
  id: string;
  name: string;
  hasKey: boolean;
  savedAt?: string;
}