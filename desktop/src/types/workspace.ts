/**
 * Shared types for the Workspace feature — covers SSE events, tool activity,
 * diff structures, session state, MCP connectors, and API request/response shapes.
 */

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
  channel: 'whatsapp' | 'telegram' | 'discord' | 'email';
  message: string;
  recoverable: boolean;
}

/** Emitted when the agent auto-activates a connector mid-turn (use_connector). */
export interface ConnectorActivatedPayload {
  sessionId: string;
  id: string;
  name: string;
  source: 'agent';
  isCustom?: boolean;
}

export interface ConnectorDeactivatedPayload {
  sessionId: string;
  id: string;
  name: string;
  source: 'agent';
}

// A bash command the agent wants to run, paused on the user's Allow/Deny while
// the session is in No Access mode (desktop/overlay). `approvalId` echoes back on
// the answer. `bash_approval_resolved` clears it (user answered elsewhere, mode
// switched to full_access, or it timed out).
export interface BashApprovalPayload {
  sessionId: string;
  approvalId: string;
  command: string;
  /** Permission type from opencode — 'bash' (default) or 'external_directory'
   *  (a read/write outside the sandbox workspace). */
  kind?: string;
}

export interface BashApprovalResolvedPayload {
  sessionId: string;
  approvalId: string;
  decision: 'allow' | 'deny';
  reason?: string;
}

export type ToolStatus = 'pending' | 'running' | 'completed' | 'error';
export type DisplayType = 'terminal' | 'file' | 'diff' | 'list' | 'search' | 'web' | 'todo' | 'mcp_app' | 'raw' | 'default';

/** A single tool invocation surfaced by the agent via SSE. */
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

// ── Diff structures ──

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

// Latest context-window usage snapshot for a session. `used` is the latest
// assistant turn's input+output+reasoning+cache figure (cumulative by nature —
// opencode re-feeds the full history each turn). `percent` = used / limit * 100.
export interface ContextUsage {
  sessionId: string;
  messageId: string;
  used: number;
  limit: number;
  percent: number;
  model: string;
  tokens: {
    input: number;
    output: number;
    reasoning: number;
    cacheRead: number;
    cacheWrite: number;
  };
}

// ── SSE event payloads ──

export interface SSEContextUsageEvent {
  sessionId: string;
  messageId: string;
  used: number;
  limit: number;
  percent: number;
  model: string;
  tokens: {
    input: number;
    output: number;
    reasoning: number;
    cacheRead: number;
    cacheWrite: number;
  };
}

export interface SSEAgentCompactionEvent {
  id: string;
  messageId: string;
  sessionId: string;
  model: string;
  auto?: boolean;
  status: 'start' | 'done';
  durationMs?: number;
}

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

// ── Workspace runtime state ──

export interface WorkspaceSession {
  sessionId: string | null;
  folderPath: string | null;
  folderName: string | null;
  isConnected: boolean;
  isInitializing: boolean;
  error: string | null;
}

export interface WorkspaceAgentState {
  isWorking: boolean;
  currentMessageId: string | null;
  streamingText: string;
}

// ── API request / response shapes ──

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

// Per-session agent bash gate (desktop app + overlay only). 'no_access' — the
// default every session starts in — prompts the user Allow/Deny for each bash
// command; 'full_access' runs them freely like today.
export type BashMode = 'no_access' | 'full_access';

export interface ChatRequest {
  message: string;
  sessionId: string;
  agent?: 'build' | 'plan';
  model?: string;
  provider?: string;
  images?: ChatImage[];
  // MCPs the user has selected for this turn — each one's tools become
  // available to the LLM. Unselected (but connected) MCPs cost zero tokens.
  mcpIds?: string[];
  imageModel?: string;
  variant?: string;
  runtime?: 'local' | 'cloud';
  // Re-asserts this session's bash gate each turn so a re-spawned backend
  // session keeps the user's choice. Defaults to no_access server-side.
  bashMode?: BashMode;
  // Overlay sends run the backend's quick-actions assistant agent instead of
  // the coding build agent.
  surface?: 'overlay' | 'desktop';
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
  // Remote channel this chat started from; absent/null for app-created chats.
  originChannel?: 'telegram' | 'whatsapp' | 'discord' | 'email' | null;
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
  status?: 'complete' | 'interrupted';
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
  runtime?: 'local' | 'cloud';
  messages: StoredMessage[];
  // Latest context-window usage, if the backend handled a turn for this session
  // this run. Used to hydrate the meter on load; null after a cold start.
  contextUsage?: ContextUsage | null;
  // Cumulative USD cost for the session (durable — from sessions.cost). Hydrates
  // the session-cost meter on load; survives reload and backend restart.
  cost?: number;
}

export interface SSESessionUpdatedEvent {
  sessionId: string;
  title: string;
}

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

// ── MCP connector types ──

/** Lightweight MCP info for the plus menu (GET /api/mcp/available). */
export interface MCPInfo {
  id: string;
  name: string;
  connected: boolean;
  requiresExtension?: boolean;
  setupInstructions?: string;
  isCustom?: boolean;
  available?: boolean;
  // Machine-bound connectors (computer-use, Chrome) that only work on the
  // desktop — hidden from the plus menu when the chat runs on Cloud.
  localOnly?: boolean;
}

/** Full MCP details for the connectors settings page (GET /api/mcp/all). */
export type MCPAuthType = 'custom_oauth' | 'oauth' | 'api_key' | 'mcp_url' | 'none';

export type GoogleServiceStatus = 'ok' | 'api_disabled' | 'scope_missing' | 'invalid_credentials' | 'unknown' | 'other';

export interface GoogleServiceCapability {
  status: GoogleServiceStatus;
  message: string;
  fixUrl?: string;
}

export interface MCPFullInfo {
  id: string;
  name: string;
  connected: boolean;
  authType: MCPAuthType;
  enabled: boolean;
  requiresExtension?: boolean;
  setupInstructions?: string;
  isCustom?: boolean;
  // Resolved reachability: true = machine-bound (stdio or loopback/private URL),
  // hidden from the plus menu on Cloud chats and never synced to the cloud device.
  localOnly?: boolean;
  // BYOK-aware connectors (Google Workspace today): per-service capability
  // map populated by backend preflight after OAuth.
  byokRequired?: boolean;
  hasByok?: boolean;
  capabilities?: Record<string, GoogleServiceCapability>;
}

export interface GoogleByokStatus {
  hasByok: boolean;
  hasTokens: boolean;
  capabilities: Record<string, GoogleServiceCapability> | null;
  redirectUri: string;
}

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
  // Resolved reachability (userChoice OR auto-detection). True = local only.
  localOnly?: boolean;
}

export interface AddCustomMCPRequest {
  name: string;
  url?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  clientId?: string;
  clientSecret?: string;
  // User-picked scope (true = local only). Advisory — the backend forces local
  // for loopback/private URLs and stdio commands regardless.
  localOnly?: boolean;
}

export interface UpdateCustomMCPRequest {
  name?: string;
  url?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  clientId?: string;
  clientSecret?: string;
  localOnly?: boolean;
}

// How a custom plugin's source is supplied.
//   npm  -> an npm package name
//   path -> a local file path on this device
//   code -> source pasted into the form (saved to a file by the backend)
export type CustomPluginSourceType = 'npm' | 'path' | 'code';

export interface CustomPluginConfig {
  id: string;
  name: string;
  sourceType: CustomPluginSourceType;
  // npm: package name. path: file path. code: backend file path of the saved code.
  source: string;
  // Original pasted code, returned so the edit form can prefill it (code type only).
  code?: string;
  // Set for code/path plugins after Crux load-checks the built bundle. 'error'
  // means it will not load; statusMessage is a plain reason to show the user.
  status?: 'ok' | 'error';
  statusMessage?: string;
  // Whether the plugin is loaded into opencode. Disabled plugins stay saved but
  // are skipped at session start. Undefined is treated as enabled.
  enabled?: boolean;
  isCustom: true;
  addedAt: string;
}

export interface AddCustomPluginRequest {
  name: string;
  sourceType: CustomPluginSourceType;
  source?: string;
  code?: string;
}

export interface UpdateCustomPluginRequest {
  name?: string;
  sourceType?: CustomPluginSourceType;
  source?: string;
  code?: string;
  enabled?: boolean;
}

export interface MCPAuthUrlResponse {
  success: boolean;
  url?: string;
  authType: MCPAuthType;
  error?: string;
}

export interface MCPStatusItem {
  connected: boolean;
  tools: number;
}

export interface MCPStatusResponse {
  status: Record<string, MCPStatusItem>;
}

// ── Model selection ──

export interface SelectedModel {
  providerId: string;
  modelName: string;
}

/** Rich per-model metadata from the models.dev catalog — drives the model-detail
 *  hover card on the input-box provider icon. */
export interface ModelDetail {
  name: string;
  description?: string;
  reasoning: boolean;
  /** reasoning_options effort enum, when the model exposes one. */
  effort: string[];
  vision: boolean;
  pdf: boolean;
  toolCall: boolean;
  /** Context-window size in tokens (null when the catalog omits it). */
  contextLimit: number | null;
  /** Max output tokens (null when the catalog omits it). */
  outputLimit: number | null;
  /** Training-knowledge cutoff (e.g. '2026-01'). */
  knowledge?: string;
  releaseDate?: string;
  /** Per-1M-token pricing when the catalog carries it. */
  cost?: { input?: number; output?: number };
}

export interface ProviderStatus {
  id: string;
  name: string;
  hasKey: boolean;
  savedAt?: string;
  /** models.dev brand logo URL for long-tail providers (featured ones use bundled assets). */
  logo?: string | null;
  /** Local endpoint provider (Ollama etc.) — no API key, dynamic model list. */
  isLocal?: boolean;
  models?: string[];
  /** Detected per-model capabilities (Ollama /api/show) — local providers only. */
  modelCapabilities?: Record<string, { tools: boolean; vision: boolean; thinking: boolean; audio: boolean }>;
  /** Per-model reasoning-effort levels from models.dev — dynamic providers (opencode Zen/Go, Copilot). */
  modelEffortLevels?: Record<string, string[]>;
  /** Per-model catalog details for the hover card — keyed by model id. */
  modelDetails?: Record<string, ModelDetail>;
  /** Authorized via a connected OAuth subscription (ChatGPT / Copilot / Grok). */
  hasSubscription?: boolean;
  /** opencode Zen: the subset of `models` that are free (cost-0) — usable keyless. */
  freeModels?: string[];
}

/** One subscription-capable provider from GET /api/subscriptions. */
export interface SubscriptionInfo {
  id: string;
  name: string;
  connected: boolean;
  methodLabel?: string;
  connectedAt?: string;
  /** OAuth method labels the running engine offers (may be empty if none up yet). */
  oauthMethods: string[];
  available: boolean;
}

export interface LocalModelInfo {
  id: string;
  contextLength?: number;
  toolCall: boolean;
  vision: boolean;
  thinking: boolean;
  audio: boolean;
}

export interface LocalEndpoint {
  id: string;
  name: string;
  baseUrl: string;
  kind: 'ollama' | 'lmstudio' | 'llamacpp' | 'openai-compatible';
  models: LocalModelInfo[];
  savedAt: string;
  lastSeenAt?: string;
}

/** Scan/validate result — same shape as a saved endpoint minus identity fields. */
export interface ProbedLocalEndpoint {
  baseUrl: string;
  kind: LocalEndpoint['kind'];
  models: LocalModelInfo[];
}