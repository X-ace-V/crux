/** Shape of the value provided by WorkspaceContext — consumed via useWorkspace(). */

import type { ToolEvent, FileDiff, ContextUsage, ChatImage, SelectedModel, ProviderStatus, BashMode, BashApprovalPayload } from '../../types/workspace';
import type { Message, ThinkingStep, Attachment } from '../../types/chat';
import type { ReconnectState } from '../../hooks/useWorkspaceSSE';
import type { WorkspaceToastKind } from '../../components/WorkspaceToast';
import type { ScrollAnchor } from '../../hooks/useSessionStore';

/** A single transient message for the overlay's shared status banner. Errors
 *  win over status; severity drives the banner color (red / green / blue). */
export interface OverlayMessage {
  text: string;
  severity: 'error' | 'success' | 'progress' | 'info';
}

export interface WorkspaceContextType {
  sessionId: string | null;
  sessionTitle: string | null;
  folderPath: string | null;
  folderName: string | null;
  isInitializing: boolean;
  isConnected: boolean;
  isFolderConnected: boolean;

  /** Network resilience state — 'reconnecting' means auto-retry is in progress */
  reconnectState: ReconnectState;
  /** Current retry attempt (0 when connected) */
  reconnectAttempt: number;
  /** Max retries before giving up */
  maxReconnectAttempts: number;
  /** Trigger a manual reconnect after auto-retry is exhausted */
  manualReconnect: () => void;

  isAgentWorking: boolean;
  isCancelling: boolean;
  streamingText: string;
  currentMessageId: string | null;

  toolEvents: ToolEvent[];
  fileDiffs: FileDiff[];
  contextUsage: ContextUsage | null;
  /** Cumulative USD cost for the active session (durable, per-session). */
  sessionCost: number;
  thinkingSteps: ThinkingStep[];

  messages: Message[];
  isLoading: boolean;
  isResuming: boolean;

  workspaceMode: 'build' | 'plan';
  setWorkspaceMode: (mode: 'build' | 'plan') => void;

  // Per-session bash access gate (desktop app + overlay only). 'no_access' — the
  // default every session starts in — prompts the user Allow/Deny for each bash
  // command; 'full_access' runs them freely. `bashApproval` holds the command
  // currently awaiting a decision (null when none); `respondBashApproval` answers it.
  bashMode: BashMode;
  setBashMode: (mode: BashMode) => void;
  bashApproval: BashApprovalPayload | null;
  respondBashApproval: (approvalId: string, decision: 'allow' | 'deny') => void;

  // Execution runtime for the current chat: 'local' (this device) or 'cloud'
  // (the user's paired VPS). Selectable only while the chat is empty; locked
  // once the first message is sent (immutable per session).
  runtime: 'local' | 'cloud';
  setRuntime: (r: 'local' | 'cloud') => void;

  // The set of MCPs the user has selected for this session. Tools from each
  // travel with chat requests; unselected (but connected) MCPs cost zero
  // tokens. Persisted per-session in localStorage.
  selectedMcpIds: string[];
  toggleSelectedMcp: (mcpId: string) => void;
  clearSelectedMcps: () => void;

  connectFolder: (path: string, name: string) => Promise<void>;
  disconnectFolder: () => Promise<void>;
  sendMessage: (text: string, images?: ChatImage[], attachments?: Attachment[], mcpIds?: string[], variant?: string) => Promise<void>;
  cancelGeneration: () => Promise<void>;
  clearToolEvents: () => void;
  clearFileDiffs: () => void;

  saveScrollPosition: (sessionId: string, position: number, anchor?: ScrollAnchor | null) => void;
  getScrollPosition: (sessionId: string) => number;
  getScrollAnchor: (sessionId: string) => ScrollAnchor | null;

  // Fetches a session's messages/tools/diffs and swaps the active session.
  // Used in overlay mode — no URL to navigate to, so the URL-sync effect
  // (which bails in overlay) can't drive session changes from the search modal.
  loadSession: (id: string) => Promise<void>;

  selectedModel: SelectedModel | null;
  setSelectedModel: (model: SelectedModel | null) => void;
  availableProviders: ProviderStatus[] | null;
  refreshProviders: () => Promise<void>;
  /** Refresh providers locally AND broadcast to the other window (desktop↔overlay)
   *  so a key/subscription/endpoint change in Settings reaches both. */
  notifyProvidersChanged: () => Promise<void>;

  selectedImageModel: string | null;
  setSelectedImageModel: (imageModelId: string) => void;

  // Raises the red "API key is not set" banner. Exposed so pre-send checks
  // (e.g., WelcomeInput) can surface it before the request hits the backend.
  showApiKeyError: (message: string) => void;

  // Surfaces the top-of-screen workspace toast — exposed so non-Workspace events
  // (e.g., a Telegram-link deeplink completing in the background) can announce
  // themselves without needing a route change or modal.
  showWorkspaceToast: (kind: WorkspaceToastKind, message: string, autoDismissMs?: number) => void;

  error: string | null;
  clearError: () => void;

  // Overlay-only: the single message shown in the cluster status banner (the
  // same spot as the Live Assist "Marking your screen" line). Folds together
  // workspace errors, missing-key warnings, and connect/disconnect status.
  overlayMessage: OverlayMessage | null;
  dismissOverlayMessage: () => void;
}
