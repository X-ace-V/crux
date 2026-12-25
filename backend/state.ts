// state.ts
import type { ServerResponse } from 'http';
import type { ChildProcess } from 'child_process';
import type { Session } from '@opencode-ai/sdk';
import { createOpencodeClient } from '@opencode-ai/sdk';
import type { ChannelSessionBinding } from './types/channel.js';
import type { TokenBreakdown } from './utils/tokenEstimator.js';

// Infer client type from SDK
export type OpencodeClient = ReturnType<typeof createOpencodeClient>;

// ── Defaults ──
const DEFAULT_ACTIVE_AGENT = 'build';

// ── Part Types ──

export interface ReasoningPart {
  id: string;
  type: 'reasoning';
  text: string;
  timestamp: number;
  order: number;
}

export interface TextPart {
  id: string;
  type: 'text';
  text: string;
  timestamp: number;
  order: number;
}

export interface ToolCallPart {
  id: string;
  type: 'tool';
  tool: string;
  status: 'pending' | 'running' | 'completed' | 'error';
  displayType: string;
  title?: string;
  input: Record<string, any>;
  output: Record<string, any>;
  parsedData: Record<string, any>;
  timestamp: number;
  order: number;
}

export interface FileDiffPart {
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

export type MessagePart = ReasoningPart | TextPart | ToolCallPart | FileDiffPart;

// ── Bash Access Mode ──

// Per-session gate for agent bash execution. Only ever active on the desktop
// app + overlay surfaces (see `bashGated`); channels/extension are never gated.
// 'no_access' (the default every session starts in) prompts the user Allow/Deny
// for each bash command; 'full_access' runs them freely like a non-gated session.
export type BashMode = 'no_access' | 'full_access';

// A bash command paused on user approval. `resolve` is the deferred that the
// permission handler (opencode path) or runShellCommand (fenced path) awaits;
// `timeout` fires the safety auto-deny so a walked-away user never wedges a run.
export interface PendingBashApproval {
  resolve: (decision: 'allow' | 'deny') => void;
  timeout: ReturnType<typeof setTimeout>;
}

// ── Message State ──

export interface MessageState {
  messageId: string;
  sessionId: string;
  parts: MessagePart[];
  textParts: Map<string, TextPart>;
  reasoningParts: Map<string, ReasoningPart>;
  toolCalls: Map<string, ToolCallPart>;
  fileDiffs: Map<string, FileDiffPart>;
  hasTextStarted: boolean;
  isComplete: boolean;
  agentName: string | null;
}

// ── Session State ──

export interface SessionState {
  sessionId: string;
  // The sessionId at the moment the OpenCode child process was spawned. CRUX_SESSION_ID
  // env in the child is frozen at that value, so any temp-file path the child reads
  // (e.g. crux-imagemodel-<id>.txt) must be keyed on this — not the live `sessionId`,
  // which gets rewritten by reassignSessionId during boot-server adoption.
  spawnSessionId: string;
  userId: string | null;
  username: string | null;
  client: OpencodeClient | null;
  opencodeSession: Session | null;
  serverProcess: ChildProcess | null;
  port: number;
  isSandboxMode: boolean;
  folderPath: string | null;
  sandboxPath: string | null;
  // Set of MCPs the user has selected for this session. Their tool definitions
  // travel with each LLM request — unselected (but connected) MCPs cost zero
  // tokens. Multi-select on the web; channels still effectively use a single
  // entry by clearing+adding.
  activeMcpIds: Set<string>;
  connectedMcpIds: Set<string>;
  // Connectors the AGENT pulled in mid-turn via use_connector. Reconcile spares
  // these — the frontend's per-turn mcpIds only reflects the user's plus-menu
  // picks, and dropping an agent activation between turns breaks follow-ups
  // ("compose a mail" then "make it shorter").
  agentActivatedMcpIds: Set<string>;
  currentModel: string;
  currentProvider: string;
  // Channels: true only after a /provider or /model choice; otherwise the
  // current provider/model is an automatic default, re-resolved every message.
  modelExplicit?: boolean;
  // Provider keys this opencode instance has loaded (env at spawn, or applied
  // later with auth.set + instance.dispose). opencode reads keys once per instance.
  liveKeys?: Map<string, string>;
  currentImageModel: string;
  messageStates: Map<string, MessageState>;
  pendingMessageIds: Set<string>;
  sdkToDbMessageId: Map<string, string>;
  messageRoles: Map<string, string>;
  completedMessageIds: Set<string>;
  currentAssistantMessageId: string | null;
  mappingAttempted: Set<string>;
  pendingDiffs: Array<{ path: string; diffString: string | undefined; timestamp: number }>;
  activeAgent: string;
  eventAbortController: AbortController | null;
  lastTokenBreakdown: TokenBreakdown | null;
  // True between cancelRoute calling abort() and session.idle arriving — suppresses the expected abort error
  wasCancelled: boolean;
  // Set after fetch failed so handleSessionIdle can cancel it if OpenCode recovers naturally
  fetchFailedWatchdog: ReturnType<typeof setTimeout> | null;
  // Flipped by destroyExtensionSession before killing the opencode process — lets in-flight
  // callers (firePrompt retry loop, the 'close' handler) distinguish intentional shutdown
  // from a real crash and stop retrying against a dead port.
  isShuttingDown: boolean;
  // `${messageId}:${errorCode}` of the last provider error we surfaced — used
  // to dedup the SDK's repeating `info.error` ticks so the user gets one
  // banner per real failure, not a stream of identical errors.
  lastErrorDedupKey: string | null;
  // Fires if an in-flight prompt produces zero session events for the
  // configured window — covers the case where opencode/the provider SDK is
  // silently retrying a 429 (or otherwise wedged) and never surfaces info.error.
  // Without this the spinner runs forever from the user's POV.
  noProgressWatchdog: NodeJS.Timeout | null;
  // Latest opencode retry reason (session.status type "retry") for the in-flight prompt,
  // e.g. "Unable to connect". The watchdog shows it instead of guessing a cause.
  lastRetryError: string | null;
  // First provider error of the in-flight prompt, for channels to relay. Reset to
  // null when a prompt is armed; '' once delivered so a re-emit isn't sent twice.
  turnError?: string | null;
  // Last Markdown memory block injected into this OpenCode session.
  // Used to avoid appending identical memory snapshots on every turn.
  lastMarkdownMemoryPrompt: string | null;
  // Last "active connectors" block injected into this OpenCode session.
  // Re-injected only when the active connector set changes, so the model always
  // knows which connectors are live without re-running find_connectors.
  lastActiveConnectorsPrompt: string | null;
  // messageId → epoch ms when a `compaction` part first appeared for that
  // assistant message. Used to compute durationMs when the message completes,
  // so the inline "Compaction" step can show how long it took. Cleared in
  // resetMessageTracking.
  compactionStartTimes: Map<string, number>;
  // Manual /compact only: opencode streams the summary as a normal assistant
  // message after the marker. For user-initiated compaction we hide it (divider
  // only). pendingCompactionSummary flags "the next assistant message is that
  // summary"; its id lands in compactionSummaryMessageIds and is suppressed.
  // Auto-compaction does NOT set these — its summary stays visible.
  pendingCompactionSummary: boolean;
  compactionSummaryMessageIds: Set<string>;
  // Bash approval gate. `bashGated` is fixed at spawn: true only for desktop/
  // overlay-spawned sessions, so channels/extension never emit approval prompts.
  // `bashMode` is the live per-session toggle (default 'no_access'); the frontend
  // pushes changes via POST /bash-mode and it's re-asserted on each chat request.
  // `pendingBashApprovals` maps an approval id → the deferred awaiting the user's
  // Allow/Deny (opencode permissionID, or a fenced-path synthetic id).
  bashGated: boolean;
  bashMode: BashMode;
  pendingBashApprovals: Map<string, PendingBashApproval>;
}

// ── Context Usage ──

// Snapshot of the latest assistant turn's context-window usage for a session.
// `used` is the latest turn's input+output+reasoning+cache.read+cache.write —
// cumulative by nature (opencode re-feeds the full history each turn), so this
// already reflects the whole session; never sum across turns. `percent` is
// round(used / limit * 100). Stored in a process-level map (contextUsage.ts)
// so it outlives SessionState and is shared across windows on one backend.
export interface ContextUsagePayload {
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

// ── Event Buffer (network resilience) ──

export interface EventBufferEntry {
  seq: number;
  eventType: string;
  eventData: unknown;
  timestamp: number;
}

// ── Global State ──

export interface GlobalState {
  sseClients: Set<ServerResponse>;
  sessions: Map<string, SessionState>;
  usedPorts: Set<number>;
  // Tracks the unadopted boot sandbox created at startup — cleared once adopted by a real chat session.
  // NOT a "current session" pointer — each request resolves its own session via sessionId.
  bootSessionId: string | null;
  channelSessions: Map<string, ChannelSessionBinding>;
  // Ring buffer of recent SSE events for replay on client reconnect.
  // Enables seamless recovery when the network drops mid-response.
  eventBuffer: EventBufferEntry[];
  eventSeq: number;
}

export const createSessionState = (
  sessionId: string,
  port: number,
  isSandboxMode: boolean = true,
  folderPath: string | null = null,
  sandboxPath: string | null = null,
): SessionState => ({
  sessionId,
  spawnSessionId: sessionId,
  userId: null,
  username: null,
  client: null,
  opencodeSession: null,
  serverProcess: null,
  port,
  isSandboxMode,
  folderPath,
  sandboxPath,
  activeMcpIds: new Set(),
  connectedMcpIds: new Set(),
  agentActivatedMcpIds: new Set(),
  currentModel: '',
  currentProvider: '',
  currentImageModel: '',
  messageStates: new Map(),
  pendingMessageIds: new Set(),
  sdkToDbMessageId: new Map(),
  messageRoles: new Map(),
  completedMessageIds: new Set(),
  currentAssistantMessageId: null,
  mappingAttempted: new Set(),
  pendingDiffs: [],
  activeAgent: DEFAULT_ACTIVE_AGENT,
  eventAbortController: null,
  lastTokenBreakdown: null,
  wasCancelled: false,
  fetchFailedWatchdog: null,
  isShuttingDown: false,
  lastErrorDedupKey: null,
  noProgressWatchdog: null,
  lastRetryError: null,
  lastMarkdownMemoryPrompt: null,
  lastActiveConnectorsPrompt: null,
  compactionStartTimes: new Map(),
  pendingCompactionSummary: false,
  compactionSummaryMessageIds: new Set(),
  bashGated: false,
  bashMode: 'no_access',
  pendingBashApprovals: new Map(),
});

export const globalState: GlobalState = {
  sseClients: new Set(),
  sessions: new Map(),
  usedPorts: new Set(),
  bootSessionId: null,
  channelSessions: new Map(),
  eventBuffer: [],
  eventSeq: 0,
};

// ── Legacy State Facade ──

export interface State {
  client: OpencodeClient | null;
  session: Session | null;
  serverProcess: ChildProcess | null;
  sseClients: Set<ServerResponse>;
  sseResponse: Set<ServerResponse>;
  currentSessionId: string | null;
  messageStates: Map<string, MessageState>;
  pendingMessageIds: Set<string>;
  sdkToDbMessageId: Map<string, string>;
  isSandboxMode: boolean;
  currentFolderPath: string | null;
  currentModel: string;
  currentProvider: string;
  currentImageModel: string;
}

/** @deprecated Use explicit sessionState from request params instead of this global proxy. */
const findAnySession = (): SessionState | undefined => {
  for (const [, sessionState] of globalState.sessions) {
    if (sessionState.client) return sessionState;
  }
  return undefined;
};

const readLegacyStateProperty = (property: string, fallbackSession?: SessionState): unknown => {
  switch (property) {
    case 'client':
      return fallbackSession?.client ?? null;
    case 'session':
      return fallbackSession?.opencodeSession ?? null;
    case 'serverProcess':
      return fallbackSession?.serverProcess ?? null;
    case 'sseClients':
    case 'sseResponse':
      return globalState.sseClients;
    case 'currentSessionId':
      return fallbackSession?.sessionId ?? null;
    case 'messageStates':
      return fallbackSession?.messageStates ?? new Map();
    case 'pendingMessageIds':
      return fallbackSession?.pendingMessageIds ?? new Set();
    case 'sdkToDbMessageId':
      return fallbackSession?.sdkToDbMessageId ?? new Map();
    case 'isSandboxMode':
      return fallbackSession?.isSandboxMode ?? true;
    case 'currentFolderPath':
      return fallbackSession?.folderPath ?? null;
    case 'currentModel':
      return fallbackSession?.currentModel ?? '';
    case 'currentProvider':
      return fallbackSession?.currentProvider ?? '';
    case 'currentImageModel':
      return fallbackSession?.currentImageModel ?? '';
    default:
      return undefined;
  }
};

const writeLegacyStateProperty = (property: string, value: unknown, fallbackSession?: SessionState): void => {
  switch (property) {
    case 'client':
      if (fallbackSession) fallbackSession.client = value as OpencodeClient | null;
      return;
    case 'session':
      if (fallbackSession) fallbackSession.opencodeSession = value as Session | null;
      return;
    case 'serverProcess':
      if (fallbackSession) fallbackSession.serverProcess = value as ChildProcess | null;
      return;
    case 'sseClients':
    case 'sseResponse':
      return;
    case 'currentSessionId':
      return;
    case 'isSandboxMode':
      if (fallbackSession) fallbackSession.isSandboxMode = value as boolean;
      return;
    case 'currentFolderPath':
      if (fallbackSession) fallbackSession.folderPath = value as string | null;
      return;
    case 'currentModel':
      if (fallbackSession) fallbackSession.currentModel = value as string;
      return;
    case 'currentProvider':
      if (fallbackSession) fallbackSession.currentProvider = value as string;
      return;
    case 'currentImageModel':
      if (fallbackSession) fallbackSession.currentImageModel = value as string;
      return;
    default:
      return;
  }
};

/** @deprecated Use explicit sessionState lookups. This proxy picks an arbitrary session. */
export const state: State = new Proxy({} as State, {
  get(_target, property: string) {
    return readLegacyStateProperty(property, findAnySession());
  },
  set(_target, property: string, value) {
    writeLegacyStateProperty(property, value, findAnySession());
    return true;
  },
});
