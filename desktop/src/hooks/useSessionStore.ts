// Per-session state store. Manages a Map<string, SessionLiveState> in a ref.
// SSE events route here; only the active session's data flows to React state.

import { useRef, useCallback } from 'react';
import type {
  ToolEvent,
  FileDiff,
  SSEAgentStreamEvent,
  SSEAgentToolEvent,
  SSEFileChangeEvent,
  SelectedModel,
} from '../types/cowork';
import type { Message, ThinkingStep, InlineBlock } from '../types/chat';

// --- Per-session live state ---

export interface SessionLiveState {
  // Core state
  messages: Message[];
  streamingText: string;
  currentMessageId: string | null;
  isAgentWorking: boolean;
  isThinkingComplete: boolean;
  thinkingSteps: ThinkingStep[];
  toolEvents: ToolEvent[];
  fileDiffs: FileDiff[];
  sessionTitle: string | null;
  isLoading: boolean;

  // SSE accumulation state (per-session, replaces shared refs)
  textParts: Map<string, string>;
  currentTextMessageId: string | null;
  previousStreamsText: string;
  currentReasoning: {
    messageId: string;
    currentHeader: string | null;
    text: string;
  } | null;

  // Inline block accumulation state
  inlineBlocks: InlineBlock[];
  lastBlockType: 'reasoning' | 'tools' | 'text' | 'agent_switch' | null;
  frozenTextContents: string[];

  // Active agent tracking
  activeAgent: string | null;

  // Per-session model selection (restored on tab switch)
  selectedModel: SelectedModel | null;

  // UI state preservation
  scrollPosition: number;
  scrollAnchor: ScrollAnchor | null;
}

export interface ScrollAnchor {
  messageKey: string;
  offset: number;
}

const STREAM_SEPARATOR = '\n\n---\n\n';

// Agent metadata for inline UI rendering (colors + display names)
const AGENT_INFO: Record<string, { displayName: string; color: string }> = {
  build: { displayName: 'Build', color: '#3B82F6' },
  planner: { displayName: 'Planner', color: '#10B981' },
  reviewer: { displayName: 'Code Reviewer', color: '#F59E0B' },
  simplifier: { displayName: 'Simplifier', color: '#8B5CF6' },
  researcher: { displayName: 'Researcher', color: '#06B6D4' },
  debugger: { displayName: 'Debugger', color: '#EF4444' },
  finance: { displayName: 'Finance Analyst', color: '#D97706' },
};

function getAgentInfo(agentName: string): { displayName: string; color: string } {
  return AGENT_INFO[agentName] || { displayName: agentName, color: '#6B7280' };
}

function createEmptyState(): SessionLiveState {
  return {
    messages: [],
    streamingText: '',
    currentMessageId: null,
    isAgentWorking: false,
    isThinkingComplete: false,
    thinkingSteps: [],
    toolEvents: [],
    fileDiffs: [],
    sessionTitle: null,
    isLoading: false,
    textParts: new Map(),
    currentTextMessageId: null,
    previousStreamsText: '',
    currentReasoning: null,
    inlineBlocks: [],
    lastBlockType: null,
    frozenTextContents: [],
    activeAgent: null,
    selectedModel: null,
    scrollPosition: -1, // -1 means "scroll to bottom" (fresh session)
    scrollAnchor: null,
  };
}

// --- Pure helpers (shared between store and event handlers) ---

export function extractFirstHeader(text: string): string | null {
  if (!text) return null;
  const headerMatch = text.match(/^\*\*(.+?)\*\*/m);
  return headerMatch ? headerMatch[1].trim() : null;
}

export function buildThinkingSteps(messageId: string, text: string): ThinkingStep[] {
  if (!text || text.trim() === '') return [];

  const headerRegex = /^\*\*(.+?)\*\*$/gm;
  let match;
  const headers: { title: string; index: number }[] = [];

  while ((match = headerRegex.exec(text)) !== null) {
    headers.push({ title: match[1].trim(), index: match.index });
  }

  if (headers.length === 0) {
    return [{
      id: `thinking-${messageId}-0`,
      title: 'Thinking',
      subEvents: [{ type: 'log', text: text.trim() }],
      isCoworkMode: true,
    }];
  }

  const steps: ThinkingStep[] = [];
  for (let i = 0; i < headers.length; i++) {
    const currentHeader = headers[i];
    const nextHeader = headers[i + 1];
    const startPos = currentHeader.index + currentHeader.title.length + 4;
    const endPos = nextHeader ? nextHeader.index : text.length;
    const content = text.slice(startPos, endPos).trim();

    steps.push({
      id: `thinking-${messageId}-${i}`,
      title: currentHeader.title,
      subEvents: content ? [{ type: 'status', text: content }] : [],
      isCoworkMode: true,
    });
  }
  return steps;
}

/** Clean sandbox/absolute prefixes from file paths for display */
function cleanPathForDetail(filePath: string): string {
  const match = filePath.match(/[/\\]sandboxes[/\\][a-f0-9-]+[/\\](.+)$/i);
  return match ? match[1].replace(/\\/g, '/') : filePath.split(/[/\\]/).pop() || filePath;
}

/** Extract a short detail string from tool event data for inline display */
function extractToolDetail(data: SSEAgentToolEvent): string | undefined {
  const d = data.data || {};

  // Terminal / bash → show the command
  if (data.displayType === 'terminal' || data.tool === 'bash') {
    return d.command || undefined;
  }

  // File / diff tools → show cleaned file path
  if (d.filePath && typeof d.filePath === 'string') return cleanPathForDetail(d.filePath);
  if (d.path && typeof d.path === 'string') return cleanPathForDetail(d.path);

  // Web / search tools
  if (d.url && typeof d.url === 'string') return d.url;
  if (d.query && typeof d.query === 'string') return d.query;
  if (d.pattern && typeof d.pattern === 'string') return d.pattern;

  // Todo tools → show count
  if (d.todos && Array.isArray(d.todos)) {
    const count = d.todos.length;
    return count > 0 ? `${count} task${count !== 1 ? 's' : ''}` : 'no tasks';
  }

  // Skill tools
  if (d.skillName && typeof d.skillName === 'string') return d.skillName;

  // Skill discovery
  if (d.skillCount !== undefined) return `${d.skillCount} skills found`;

  // Raw / default tools → dig into nested input object
  if (d.input && typeof d.input === 'object') {
    const inp = d.input as Record<string, any>;
    for (const key of [
      'url', 'command', 'query', 'value', 'selector', 'filePath', 'path',
      'pattern', 'text', 'name', 'key', 'keys', 'tabId', 'script', 'code',
      'action', 'keyword', 'description',
    ]) {
      const val = inp[key];
      if (val && typeof val === 'string' && val.length > 0) {
        return (key === 'filePath' || key === 'path') ? cleanPathForDetail(val) : val;
      }
      if (key === 'tabId' && typeof val === 'number') return `tab ${val}`;
    }
    // Last resort: first short string value from input
    for (const val of Object.values(inp)) {
      if (val && typeof val === 'string' && val.length > 0 && val.length < 200) return val;
    }
  }

  return undefined;
}

/** Extract tool input from SSE event data for inline expand view */
function extractToolInput(data: SSEAgentToolEvent): Record<string, any> | undefined {
  const d = data.data || {};

  // Prefer explicit input object
  if (d.input && typeof d.input === 'object' && Object.keys(d.input).length > 0) {
    return d.input as Record<string, any>;
  }

  // Build from known input-like keys on the raw data object
  const result: Record<string, any> = {};
  for (const key of ['command', 'filePath', 'path', 'url', 'pattern', 'query', 'ref', 'tabId', 'selector', 'value', 'skillName', 'description', 'name', 'script', 'code', 'action', 'keyword', 'text', 'key', 'keys']) {
    if (d[key] !== undefined) {
      result[key] = d[key];
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

/** Build accumulated text from a session's textParts + previousStreamsText */
function buildAccumulatedText(s: SessionLiveState): string {
  const allPartIds = Array.from(s.textParts.keys()).sort();
  const currentStreamText = allPartIds
    .map(id => s.textParts.get(id))
    .filter(Boolean)
    .join('\n\n');

  return s.previousStreamsText
    ? s.previousStreamsText + STREAM_SEPARATOR + currentStreamText
    : currentStreamText;
}

// --- Message-building helpers (imperative, replaces the 5 useEffects) ---

function syncThinkingStepsToMessages(s: SessionLiveState): void {
  if (s.thinkingSteps.length === 0) return;
  const msgs = s.messages;
  const lastMsg = msgs[msgs.length - 1];

  if (lastMsg && lastMsg.role === 'agent' && lastMsg.isStreaming) {
    s.messages = [...msgs];
    s.messages[s.messages.length - 1] = {
      ...lastMsg,
      thinkingSteps: [...s.thinkingSteps],
      isAgentMode: true,
    };
    return;
  }

  if (!lastMsg || lastMsg.role === 'user') {
    s.messages = [
      ...msgs,
      {
        role: 'agent',
        content: '',
        isStreaming: true,
        thinkingSteps: [...s.thinkingSteps],
        isAgentMode: true,
      },
    ];
    return;
  }

  if (lastMsg.role === 'agent' && !lastMsg.isStreaming) {
    const existingThinkingId = lastMsg.thinkingSteps?.[0]?.id;
    const newThinkingId = s.thinkingSteps[0]?.id;
    if (existingThinkingId !== newThinkingId) {
      s.messages = [
        ...msgs,
        {
          role: 'agent',
          content: '',
          isStreaming: true,
          thinkingSteps: [...s.thinkingSteps],
          isAgentMode: true,
        },
      ];
    }
  }
}

function syncStreamingTextToMessages(s: SessionLiveState): void {
  if (!s.streamingText) return;
  const msgs = s.messages;
  const lastMsg = msgs[msgs.length - 1];

  if (lastMsg && lastMsg.role === 'agent' && lastMsg.isStreaming) {
    s.messages = [...msgs];
    s.messages[s.messages.length - 1] = {
      ...lastMsg,
      content: s.streamingText,
    };
    return;
  }

  if (!lastMsg || lastMsg.role === 'user') {
    s.messages = [
      ...msgs,
      {
        role: 'agent',
        content: s.streamingText,
        isStreaming: true,
        isAgentMode: true,
      },
    ];
  }
}

function syncToolEventsToMessages(s: SessionLiveState): void {
  const relevantTools = s.toolEvents.filter((t) => t.displayType !== 'mcp_app' || t.data?.appType === 'web_search' || t.data?.appType === 'image_gen');
  if (relevantTools.length === 0) return;
  if (s.messages.length === 0) return;

  const lastIdx = s.messages.length - 1;
  const lastMsg = s.messages[lastIdx];
  if (lastMsg.role !== 'agent') return;

  const toolCalls = relevantTools.map((t) => ({
    name: t.tool,
    status: t.status,
  }));

  const existingKey = (lastMsg.activeToolCalls || []).map((t) => `${t.name}:${t.status}`).join(',');
  const newKey = toolCalls.map((t) => `${t.name}:${t.status}`).join(',');
  if (existingKey === newKey) return;

  s.messages = [...s.messages];
  s.messages[lastIdx] = { ...lastMsg, activeToolCalls: toolCalls };
}

function toMcpApp(e: ToolEvent) {
  return {
    id: e.id,
    appType: e.data.appType || 'excalidraw',
    elements: e.data.elements || '',
    toolName: e.data.toolName || e.tool,
    textContent: e.data.textContent || '',
    designId: e.data.designId || '',
    title: e.data.title || '',
    editUrl: e.data.editUrl || '',
    viewUrl: e.data.viewUrl || '',
    thumbnailUrl: e.data.thumbnailUrl || '',
    candidates: e.data.candidates || undefined,
    imageUrl: e.data.imageUrl || '',
    screens: e.data.screens || undefined,
    code: e.data.code || '',
    sourceCode: e.data.sourceCode || '',
    files: e.data.files || undefined,
    filePath: e.data.filePath || '',
    compositionId: e.data.compositionId || '',
    renderStatus: e.data.renderStatus || '',
    videoUrl: e.data.videoUrl || '',
    bundleUrl: e.data.bundleUrl || '',
    renderId: e.data.renderId || '',
    durationInFrames: e.data.durationInFrames || 0,
    fps: e.data.fps || 0,
    width: e.data.width || 0,
    height: e.data.height || 0,
    html: e.data.html || '',
    description: e.data.description || '',
    markerId: e.data.markerId || '',
    // Web search fields
    query: e.data.query || '',
    topic: e.data.topic || '',
    results: e.data.results || undefined,
    images: e.data.images || undefined,
    // Image generation fields
    imageId: e.data.imageId || '',
    imagePrompt: e.data.prompt || '',
    imageMimeType: e.data.mimeType || '',
    imageAspectRatio: e.data.aspectRatio || '1:1',
    imageResponseText: e.data.responseText || '',
    // SSE payloads are untrusted — coerce non-string error/warning to '' so
    // ImageGenCard doesn't render an object as "[object Object]".
    imageError: typeof e.data.error === 'string' ? e.data.error : '',
    imageWarning: typeof e.data.warning === 'string' ? e.data.warning : '',
    imageSuccess: e.data.success ?? undefined,
    toolStatus: e.status || '',
  };
}

function deduplicateApps(apps: ReturnType<typeof toMcpApp>[]) {
  const seen = new Map<string, typeof apps[0]>();
  for (const app of apps) {
    const key = app.appType === 'remotion' ? 'remotion'
      : app.appType === 'generative_ui' ? `gen-ui-${app.markerId || app.id}`
      : app.appType === 'web_search' ? `web-search-${app.query || app.id}`
      : (app.imageUrl || app.thumbnailUrl || app.elements || app.id);
    const existing = seen.get(key);
    if (!existing) {
      seen.set(key, app);
    } else {
      const existingScore = (existing.screens?.length || 0) + (existing.code ? 1 : 0);
      const newScore = (app.screens?.length || 0) + (app.code ? 1 : 0);
      if (newScore > existingScore) seen.set(key, app);
    }
  }
  return Array.from(seen.values());
}

/** True if a card is still mid-flight (no real content arrived). */
function isPendingMcpStatus(status: string | undefined): boolean {
  return status === 'running' || status === 'pending';
}

/** Strip stuck-running mcpApps from a Message[] (pure, for history-load use). */
export function sanitizePendingMcpAppsInMessages(messages: Message[]): Message[] {
  let changed = false;
  const out = messages.map((msg) => {
    if (!msg.mcpApps || msg.mcpApps.length === 0) return msg;
    const filtered = msg.mcpApps.filter((app) => !isPendingMcpStatus(app.toolStatus));
    if (filtered.length === msg.mcpApps.length) return msg;
    changed = true;
    return { ...msg, mcpApps: filtered.length > 0 ? filtered : undefined };
  });
  return changed ? out : messages;
}

/** Drop any mcpApp still in `running`/`pending` from messages AND its tool event. */
function sanitizePendingMcpApps(s: SessionLiveState): boolean {
  const stuckIds = new Set<string>();
  let changed = false;
  const newMessages = s.messages.map((msg) => {
    if (!msg.mcpApps || msg.mcpApps.length === 0) return msg;
    const filtered = msg.mcpApps.filter((app) => {
      if (isPendingMcpStatus(app.toolStatus)) {
        stuckIds.add(app.id);
        return false;
      }
      return true;
    });
    if (filtered.length === msg.mcpApps.length) return msg;
    changed = true;
    return { ...msg, mcpApps: filtered.length > 0 ? filtered : undefined };
  });
  if (changed) s.messages = newMessages;

  if (stuckIds.size > 0) {
    const newToolEvents = s.toolEvents.filter(
      (t) => !(t.displayType === 'mcp_app' && stuckIds.has(t.id)),
    );
    if (newToolEvents.length !== s.toolEvents.length) {
      s.toolEvents = newToolEvents;
      changed = true;
    }
  }
  return changed;
}

function syncMcpAppEventsToMessages(s: SessionLiveState): void {
  // Include completed mcp_app events + image_gen at any status (for shimmer loading)
  const mcpAppEvents = s.toolEvents.filter(
    (t) => t.displayType === 'mcp_app' &&
           (t.status === 'completed' || t.data?.appType === 'image_gen')
  );
  if (mcpAppEvents.length === 0) return;
  if (s.messages.length === 0) return;

  // Build a Set of all tool event IDs already synced to any message
  // to avoid re-processing events that are already attached
  const alreadySynced = new Set<string>();
  for (const msg of s.messages) {
    if (msg.mcpApps) {
      for (const app of msg.mcpApps) {
        alreadySynced.add(app.id);
      }
    }
  }

  // Update existing image_gen cards when their status changes (running → completed).
  // Walk ALL agent messages, not just the last one — the running placeholder may
  // live on an earlier message if a new agent message was created mid-turn (e.g.
  // multi-stream within a single turn). Only checking lastIdx silently drops the
  // update, leaving the shimmer stuck on `running` forever.
  const imageGenUpdates = mcpAppEvents.filter(
    (e) => alreadySynced.has(e.id) && e.data?.appType === 'image_gen'
  );
  if (imageGenUpdates.length > 0) {
    let changed = false;
    const newMessages = [...s.messages];
    for (let mi = 0; mi < newMessages.length; mi++) {
      const msg = newMessages[mi];
      if (msg.role !== 'agent' || !msg.mcpApps) continue;
      let msgChanged = false;
      const updatedApps = [...msg.mcpApps];
      for (const event of imageGenUpdates) {
        const idx = updatedApps.findIndex((a) => a.id === event.id);
        if (idx >= 0) {
          updatedApps[idx] = toMcpApp(event) as any;
          msgChanged = true;
        }
      }
      if (msgChanged) {
        newMessages[mi] = { ...msg, mcpApps: updatedApps };
        changed = true;
      }
    }
    if (changed) s.messages = newMessages;
  }

  // Find only NEW events that haven't been synced yet
  const newEvents = mcpAppEvents.filter((e) => !alreadySynced.has(e.id));
  if (newEvents.length === 0) return;

  // Attach new events to the LAST agent message (the one currently streaming/just completed)
  const lastIdx = s.messages.length - 1;
  const lastMsg = s.messages[lastIdx];
  if (lastMsg.role !== 'agent') return;

  let apps = newEvents.map(toMcpApp);

  // Remotion: merge ALL create_video events' files into a single card (defer until idle)
  const remotionApps = s.isAgentWorking ? [] : apps.filter((a) => a.appType === 'remotion');
  const nonRemotionApps = apps.filter((a) => a.appType !== 'remotion');

  if (remotionApps.length > 0) {
    const mergedFiles: Record<string, string> = {};
    for (const app of remotionApps) {
      if (app.files && typeof app.files === 'object') {
        Object.assign(mergedFiles, app.files);
      }
    }
    const successEvents = remotionApps.filter((a) => a.renderStatus !== 'error');
    const latest = successEvents.length > 0
      ? successEvents[successEvents.length - 1]
      : remotionApps[remotionApps.length - 1];
    let bestDuration = 0, bestFps = 0, bestWidth = 0, bestHeight = 0;
    for (const app of remotionApps) {
      if ((app.durationInFrames || 0) > bestDuration) bestDuration = app.durationInFrames || 0;
      if ((app.fps || 0) > bestFps) bestFps = app.fps || 0;
      if ((app.width || 0) > bestWidth) bestWidth = app.width || 0;
      if ((app.height || 0) > bestHeight) bestHeight = app.height || 0;
    }
    nonRemotionApps.push({
      ...latest,
      files: Object.keys(mergedFiles).length > 0 ? mergedFiles : undefined,
      sourceCode: Object.keys(mergedFiles).length > 0
        ? Object.values(mergedFiles).join('\n\n')
        : latest.sourceCode,
      durationInFrames: bestDuration || latest.durationInFrames,
      fps: bestFps || latest.fps,
      width: bestWidth || latest.width,
      height: bestHeight || latest.height,
    });
  }

  const newApps = deduplicateApps(nonRemotionApps);
  if (newApps.length === 0) return;

  // Merge with existing mcpApps on the last message (preserves previously synced apps)
  const existing = (lastMsg.mcpApps || []) as ReturnType<typeof toMcpApp>[];
  const merged = deduplicateApps([...existing, ...newApps]);

  const existingKey = existing.map((a: any) => `${a.id}:${a.appType === 'remotion' ? Object.keys(a.files || {}).length : ''}`).join(',');
  const newKey = merged.map((a) => `${a.id}:${a.appType === 'remotion' ? Object.keys(a.files || {}).length : ''}`).join(',');
  if (existingKey === newKey) return;

  s.messages = [...s.messages];
  s.messages[lastIdx] = { ...lastMsg, mcpApps: merged };
}

function syncInlineBlocksToMessages(s: SessionLiveState): void {
  if (s.inlineBlocks.length === 0) return;
  const msgs = s.messages;
  const lastMsg = msgs[msgs.length - 1];

  if (lastMsg && lastMsg.role === 'agent' && lastMsg.isStreaming) {
    s.messages = [...msgs];
    s.messages[s.messages.length - 1] = {
      ...lastMsg,
      messageId: lastMsg.messageId || s.currentMessageId || undefined,
      inlineBlocks: [...s.inlineBlocks],
    };
    return;
  }

  // If no streaming agent message exists yet, create one
  if (!lastMsg || lastMsg.role === 'user') {
    s.messages = [
      ...msgs,
      {
        role: 'agent',
        content: '',
        messageId: s.currentMessageId || undefined,
        isStreaming: true,
        isAgentMode: true,
        inlineBlocks: [...s.inlineBlocks],
      },
    ];
  }
}

function markMessageComplete(s: SessionLiveState): void {
  if (s.messages.length === 0) return;
  const lastMsg = s.messages[s.messages.length - 1];
  if (lastMsg && lastMsg.role === 'agent' && lastMsg.isStreaming) {
    s.messages = [...s.messages];
    s.messages[s.messages.length - 1] = {
      ...lastMsg,
      isStreaming: false,
      thinkingSteps: s.thinkingSteps.length > 0 ? [...s.thinkingSteps] : lastMsg.thinkingSteps,
      fullThinkingHistory: s.thinkingSteps.length > 0 ? [...s.thinkingSteps] : undefined,
      inlineBlocks: s.inlineBlocks.length > 0 ? [...s.inlineBlocks] : lastMsg.inlineBlocks,
    };
    s.isLoading = false;
  }
}

/**
 * Re-open the last agent message for continued streaming.
 *
 * The backend sometimes emits `session_idle` mid-turn (subagent handoff, brief
 * pause) and then the agent resumes streaming for the same user prompt. Without
 * intervention, the prematurely-finalized message would show a copy button and
 * the resumed content would either be dropped or spawn a second agent bubble
 * with its own copy button — bug visible to the user as multiple copy buttons
 * inside one logical response.
 *
 * This helper undoes the premature finalize when called from any "agent is
 * active" handler: flips `isStreaming` back to true on the last agent message
 * (hides the copy button via the `!message.isStreaming` gate in MessageBubble)
 * and restores per-session scratch state so subsequent blocks append onto the
 * SAME message instead of starting fresh or being silently dropped by the
 * sync-to-messages helpers (which only update when `lastMsg.isStreaming`).
 *
 * Returns true when a re-open happened so callers can short-circuit any
 * "this is a new turn" branches.
 */
function reopenLastAgentMessage(s: SessionLiveState): boolean {
  if (s.messages.length === 0) return false;
  const lastIdx = s.messages.length - 1;
  const lastMsg = s.messages[lastIdx];
  if (!lastMsg || lastMsg.role !== 'agent' || lastMsg.isStreaming) return false;

  s.messages = [...s.messages];
  s.messages[lastIdx] = { ...lastMsg, isStreaming: true };

  // Carry the prior turn's inline blocks into scratch so new blocks append
  // after them rather than starting an empty list.
  s.inlineBlocks = lastMsg.inlineBlocks ? [...lastMsg.inlineBlocks] : [];

  // Seed previousStreamsText with the prior accumulated content so subsequent
  // text events extend it (the existing multi-stream-within-turn mechanism).
  // Once a real text event arrives, streamingText becomes
  //   previousStreamsText + STREAM_SEPARATOR + new-part-text
  // and message.content (used by the copy button) ends up holding the full
  // prior+resumed text — which is exactly what we want copy to grab.
  const priorContent = lastMsg.content || '';
  s.previousStreamsText = priorContent;
  s.streamingText = priorContent;

  // Freeze the prior content so the "first text block of the resumed
  // sub-stream" gets only the NEW text via streamingText.slice(frozenTotal.length).
  // Without this, the new text block would re-include all prior content and
  // visually duplicate it on top of the carried-over inline blocks.
  // STREAM_SEPARATOR is the separator buildAccumulatedText injects between
  // previousStreamsText and currentStreamText — include it in the freeze so
  // the slice math lines up.
  s.frozenTextContents = priorContent ? [priorContent + STREAM_SEPARATOR] : [];
  s.textParts.clear();
  s.currentTextMessageId = null;

  // lastBlockType = null forces the next event (whatever its type) to push a
  // FRESH block rather than updating the prior turn's last block in-place and
  // overwriting its content.
  s.lastBlockType = null;
  s.currentMessageId = null;
  s.currentReasoning = null;
  s.isAgentWorking = true;
  s.isLoading = false;

  return true;
}

// --- React state sync callback type ---

export interface ActiveSessionSync {
  setMessages: React.Dispatch<React.SetStateAction<Message[]>>;
  setStreamingText: React.Dispatch<React.SetStateAction<string>>;
  setCurrentMessageId: React.Dispatch<React.SetStateAction<string | null>>;
  setIsAgentWorking: React.Dispatch<React.SetStateAction<boolean>>;
  setIsThinkingComplete: React.Dispatch<React.SetStateAction<boolean>>;
  setThinkingSteps: (steps: ThinkingStep[]) => void;
  setToolEvents: (events: ToolEvent[]) => void;
  setFileDiffs: (diffs: FileDiff[]) => void;
  setStreamingForSessionId: React.Dispatch<React.SetStateAction<string | null>>;
  setIsLoading: React.Dispatch<React.SetStateAction<boolean>>;
}

// --- The hook ---

export const useSessionStore = () => {
  const mapRef = useRef<Map<string, SessionLiveState>>(new Map());
  const activeSessionIdRef = useRef<string | null>(null);
  const syncRef = useRef<ActiveSessionSync | null>(null);
  // Tracks a session whose idle-clear was deferred because syncRef wasn't registered yet.
  // Applied immediately when setActiveSession fires for that session (race-condition fix).
  const pendingIdleClear = useRef<string | null>(null);

  /** Register the active session ID and React state setters */
  const setActiveSession = useCallback((sessionId: string | null, sync: ActiveSessionSync | null) => {
    activeSessionIdRef.current = sessionId;
    syncRef.current = sync;

    // Flush any idle-clear that arrived before this registration
    if (pendingIdleClear.current && pendingIdleClear.current === sessionId && sync) {
      const s = mapRef.current.get(sessionId);
      if (s) {
        sync.setIsAgentWorking(false);
        sync.setCurrentMessageId(null);
        sync.setMessages(s.messages);
        sync.setIsLoading(false);
        sync.setStreamingForSessionId(null);
      }
      pendingIdleClear.current = null;
    }
  }, []);

  /** Immediately set active session ID (synchronous, no useEffect delay).
   *  Call this when creating a new session to prevent SSE events from
   *  leaking into the previous session's React state. */
  const setActiveSessionId = useCallback((sessionId: string | null) => {
    activeSessionIdRef.current = sessionId;
  }, []);

  const getState = useCallback((sessionId: string): SessionLiveState | undefined => {
    return mapRef.current.get(sessionId);
  }, []);

  const initSession = useCallback((sessionId: string) => {
    if (!mapRef.current.has(sessionId)) {
      mapRef.current.set(sessionId, createEmptyState());
    }
  }, []);

  const removeSession = useCallback((sessionId: string) => {
    mapRef.current.delete(sessionId);
  }, []);

  const saveScrollPosition = useCallback((sessionId: string, position: number, anchor?: ScrollAnchor | null) => {
    const s = mapRef.current.get(sessionId);
    if (s) {
      s.scrollPosition = position;
      if (anchor !== undefined) s.scrollAnchor = anchor;
    }
  }, []);

  const getScrollPosition = useCallback((sessionId: string): number => {
    return mapRef.current.get(sessionId)?.scrollPosition ?? -1;
  }, []);

  const getScrollAnchor = useCallback((sessionId: string): ScrollAnchor | null => {
    return mapRef.current.get(sessionId)?.scrollAnchor ?? null;
  }, []);

  const clearAll = useCallback(() => {
    mapRef.current.clear();
    activeSessionIdRef.current = null;
  }, []);

  const setMessages = useCallback((sessionId: string, messages: Message[]) => {
    const s = mapRef.current.get(sessionId);
    if (!s) return;
    s.messages = messages;
    if (sessionId === activeSessionIdRef.current) {
      syncRef.current?.setMessages(messages);
    }
  }, []);

  const setSessionState = useCallback((sessionId: string, partial: Partial<Pick<SessionLiveState, 'messages' | 'toolEvents' | 'fileDiffs' | 'thinkingSteps' | 'sessionTitle' | 'isLoading' | 'streamingText' | 'currentMessageId' | 'isAgentWorking' | 'isThinkingComplete'>>) => {
    const s = mapRef.current.get(sessionId);
    if (!s) return;
    Object.assign(s, partial);
    if (sessionId === activeSessionIdRef.current && syncRef.current) {
      const sync = syncRef.current;
      if (partial.messages !== undefined) sync.setMessages(partial.messages);
      if (partial.toolEvents !== undefined) sync.setToolEvents(partial.toolEvents);
      if (partial.fileDiffs !== undefined) sync.setFileDiffs(partial.fileDiffs);
      if (partial.thinkingSteps !== undefined) sync.setThinkingSteps(partial.thinkingSteps);
      if (partial.isLoading !== undefined) sync.setIsLoading(partial.isLoading);
      if (partial.streamingText !== undefined) sync.setStreamingText(partial.streamingText);
      if (partial.currentMessageId !== undefined) sync.setCurrentMessageId(partial.currentMessageId);
      if (partial.isAgentWorking !== undefined) sync.setIsAgentWorking(partial.isAgentWorking);
      if (partial.isThinkingComplete !== undefined) sync.setIsThinkingComplete(partial.isThinkingComplete);
    }
  }, []);

  /** Push full state from the store to React (for tab switch) */
  const pushToReact = useCallback((sessionId: string) => {
    const s = mapRef.current.get(sessionId);
    const sync = syncRef.current;
    if (!s || !sync) return;
    sync.setMessages(s.messages);
    sync.setStreamingText(s.streamingText);
    sync.setCurrentMessageId(s.currentMessageId);
    sync.setIsAgentWorking(s.isAgentWorking);
    sync.setIsThinkingComplete(s.isThinkingComplete);
    sync.setThinkingSteps(s.thinkingSteps);
    sync.setToolEvents(s.toolEvents);
    sync.setFileDiffs(s.fileDiffs);
    sync.setStreamingForSessionId(s.isAgentWorking ? sessionId : null);
    sync.setIsLoading(s.isLoading);
  }, []);

  // --- Helpers to sync active session React state after store mutation ---

  const isActive = (sessionId: string): boolean => {
    return sessionId === activeSessionIdRef.current;
  };

  const syncActiveAfterStream = (sessionId: string, s: SessionLiveState) => {
    // Only push to React if this is the active (visible) session.
    // Background sessions accumulate state in the store Map; it gets
    // pushed via pushToReact() when the user switches tabs.
    if (!isActive(sessionId) || !syncRef.current) return;
    const sync = syncRef.current;
    sync.setStreamingText(s.streamingText);
    sync.setCurrentMessageId(s.currentMessageId);
    sync.setIsAgentWorking(s.isAgentWorking);
    sync.setIsThinkingComplete(s.isThinkingComplete);
    sync.setIsLoading(s.isLoading);
    sync.setMessages(s.messages);
    sync.setStreamingForSessionId(sessionId);
  };

  const syncActiveAfterReasoning = (sessionId: string, s: SessionLiveState) => {
    if (!isActive(sessionId) || !syncRef.current) return;
    const sync = syncRef.current;
    sync.setThinkingSteps(s.thinkingSteps);
    sync.setCurrentMessageId(s.currentMessageId);
    sync.setIsAgentWorking(s.isAgentWorking);
    sync.setIsThinkingComplete(s.isThinkingComplete);
    sync.setMessages(s.messages);
    sync.setStreamingForSessionId(sessionId);
  };

  const syncActiveAfterTool = (sessionId: string, s: SessionLiveState) => {
    if (!isActive(sessionId) || !syncRef.current) return;
    const sync = syncRef.current;
    sync.setToolEvents(s.toolEvents);
    sync.setFileDiffs(s.fileDiffs);
    sync.setIsAgentWorking(s.isAgentWorking);
    sync.setMessages(s.messages);
  };

  const syncActiveAfterIdle = (sessionId: string, s: SessionLiveState) => {
    if (!isActive(sessionId)) return;
    if (!syncRef.current) {
      // syncRef not registered yet — defer until setActiveSession fires
      pendingIdleClear.current = sessionId;
      return;
    }
    const sync = syncRef.current;
    sync.setIsAgentWorking(false);
    sync.setCurrentMessageId(null);
    sync.setMessages(s.messages);
    sync.setIsLoading(false);
    sync.setStreamingForSessionId(null);
    pendingIdleClear.current = null;
  };

  // --- Process methods ---

  const processStreamEvent = useCallback((sessionId: string, data: SSEAgentStreamEvent) => {
    let s = mapRef.current.get(sessionId);
    if (!s) {
      mapRef.current.set(sessionId, createEmptyState());
      s = mapRef.current.get(sessionId)!;
    }

    // Premature-idle recovery: the agent emitted `session_idle` and got finalized,
    // but it's still streaming. Re-open the last bubble so this stream extends it
    // instead of spawning a duplicate message with its own copy button.
    reopenLastAgentMessage(s);

    const messageId = data.messageId || 'unknown';
    const partId = data.id;

    // Handle messageId transitions (multiple streams within one turn)
    if (s.currentTextMessageId !== null && s.currentTextMessageId !== messageId) {
      const currentPartIds = Array.from(s.textParts.keys()).sort();
      const currentText = currentPartIds
        .map(id => s.textParts.get(id))
        .filter(Boolean)
        .join('\n\n');

      if (currentText) {
        s.previousStreamsText = s.previousStreamsText
          ? s.previousStreamsText + STREAM_SEPARATOR + currentText
          : currentText;
      }
      s.textParts.clear();
      s.currentTextMessageId = messageId;
    } else if (s.currentTextMessageId === null) {
      s.currentTextMessageId = messageId;
    }

    if (partId && data.text) {
      s.textParts.set(partId, data.text);
    }

    s.streamingText = buildAccumulatedText(s);

    // Update flags based on streamStatus
    if (data.streamStatus === 'start') {
      s.currentMessageId = messageId;
      s.isAgentWorking = true;
      s.isThinkingComplete = true;
      s.isLoading = false; // First stream chunk arrived — dismiss the loader
      // Belt-and-braces: a new turn is starting. If the previous turn never
      // emitted `session_idle` (SSE hang, network drop, server crash mid-stream),
      // its placeholder mcpApps would otherwise sit in `running` forever. Strip
      // them now so they don't outlive the turn that created them.
      sanitizePendingMcpApps(s);
    } else if (data.streamStatus === 'streaming') {
      s.isAgentWorking = true;
    } else if (data.streamStatus === 'end' || data.streamStatus === 'complete') {
      // text already set above
    } else if (data.isNew !== undefined || data.delta !== undefined) {
      s.currentMessageId = messageId;
      s.isAgentWorking = true;
      s.isThinkingComplete = true;
    }

    if (data.thinkingComplete) {
      s.isThinkingComplete = true;
    }

    // --- Inline blocks: text ---
    if (s.streamingText) {
      if (s.lastBlockType !== 'text') {
        // Freeze previous text content when transitioning to a new text block
        // (only if there was a prior text block).
        // CRITICAL: `s.lastBlockType = 'text'` must move INSIDE the branches
        // that actually push a new text block. If we set it unconditionally,
        // an event that fails both inner conditions (e.g., no new content past
        // the freeze point — `frozenTotal === streamingText.length`) leaves
        // `inlineBlocks` unchanged but lies about the last block type. The
        // next stream event then falls into the "update last text block" path,
        // finds the previous non-text block instead, and silently no-ops —
        // which loses every text event after that point from the rendering.
        const frozenTotal = s.frozenTextContents.join('');
        const currentTextContent = s.streamingText.slice(frozenTotal.length);
        if (frozenTotal.length > 0 && frozenTotal.length < s.streamingText.length) {
          // There's new text after frozen content — start new block
          s.inlineBlocks = [...s.inlineBlocks, { type: 'text', content: currentTextContent }];
          s.lastBlockType = 'text';
        } else if (frozenTotal.length === 0) {
          // First text block
          s.inlineBlocks = [...s.inlineBlocks, { type: 'text', content: s.streamingText }];
          s.lastBlockType = 'text';
        }
        // Else: no new content yet; leave lastBlockType as the prior non-text type
        // so the next event re-enters this branch and tries again.
      } else {
        // Update existing last text block
        const frozenTotal = s.frozenTextContents.join('');
        const currentTextContent = s.streamingText.slice(frozenTotal.length);
        const blocks = [...s.inlineBlocks];
        const lastBlock = blocks[blocks.length - 1];
        if (lastBlock && lastBlock.type === 'text') {
          blocks[blocks.length - 1] = { ...lastBlock, content: currentTextContent };
          s.inlineBlocks = blocks;
        }
      }
      syncInlineBlocksToMessages(s);
    }

    syncStreamingTextToMessages(s);
    syncActiveAfterStream(sessionId, s);
  }, []);

  const processReasoningEvent = useCallback((sessionId: string, data: {
    id: string;
    messageId?: string;
    text: string;
    contentType?: string;
    streamStatus?: string;
    isNew?: boolean;
    textStarted?: boolean;
  }) => {
    let s = mapRef.current.get(sessionId);
    if (!s) {
      mapRef.current.set(sessionId, createEmptyState());
      s = mapRef.current.get(sessionId)!;
    }

    reopenLastAgentMessage(s);

    const messageId = data.messageId || 'unknown';
    const incomingText = data.text || '';
    const incomingHeader = extractFirstHeader(incomingText);
    const currentReasoning = s.currentReasoning;

    const isNewMessage = !currentReasoning || currentReasoning.messageId !== messageId;
    const isNewHeader = currentReasoning &&
                        currentReasoning.messageId === messageId &&
                        incomingHeader &&
                        currentReasoning.currentHeader !== incomingHeader;

    if (isNewMessage || isNewHeader) {
      s.currentReasoning = {
        messageId,
        currentHeader: incomingHeader,
        text: incomingText,
      };
    } else if (s.currentReasoning) {
      s.currentReasoning.text = incomingText;
    }

    s.thinkingSteps = buildThinkingSteps(messageId, incomingText);
    s.currentMessageId = messageId;
    s.isAgentWorking = true;

    if (data.textStarted) {
      s.isThinkingComplete = true;
    }

    // --- Inline blocks: reasoning ---
    // Freeze text if transitioning from text
    if (s.lastBlockType === 'text' && s.streamingText) {
      const frozenTotal = s.frozenTextContents.join('');
      const currentTextContent = s.streamingText.slice(frozenTotal.length);
      if (currentTextContent) {
        s.frozenTextContents = [...s.frozenTextContents, currentTextContent];
      }
    }
    if (isNewMessage || s.lastBlockType !== 'reasoning') {
      // Before creating a new reasoning block, check if one already exists
      // with the same step IDs (reasoning can resume after a tool call)
      const firstStepId = s.thinkingSteps[0]?.id;
      const existingIdx = firstStepId
        ? s.inlineBlocks.findIndex(b => b.type === 'reasoning' && b.steps.length > 0 && b.steps[0].id === firstStepId)
        : -1;

      if (existingIdx >= 0) {
        // Update existing reasoning block in-place (avoids duplication)
        const blocks = [...s.inlineBlocks];
        blocks[existingIdx] = { type: 'reasoning', steps: [...s.thinkingSteps] };
        s.inlineBlocks = blocks;
      } else {
        // Truly new reasoning block
        s.inlineBlocks = [...s.inlineBlocks, { type: 'reasoning', steps: [...s.thinkingSteps] }];
      }
    } else {
      // Update last reasoning block's steps
      const blocks = [...s.inlineBlocks];
      const lastBlock = blocks[blocks.length - 1];
      if (lastBlock && lastBlock.type === 'reasoning') {
        blocks[blocks.length - 1] = { ...lastBlock, steps: [...s.thinkingSteps] };
        s.inlineBlocks = blocks;
      }
    }
    s.lastBlockType = 'reasoning';
    syncInlineBlocksToMessages(s);

    syncThinkingStepsToMessages(s);
    syncActiveAfterReasoning(sessionId, s);
  }, []);

  const processToolEvent = useCallback((sessionId: string, data: SSEAgentToolEvent) => {
    let sessionState = mapRef.current.get(sessionId);
    if (!sessionState) {
      mapRef.current.set(sessionId, createEmptyState());
      sessionState = mapRef.current.get(sessionId)!;
    }

    reopenLastAgentMessage(sessionState);

    const toolEvent: ToolEvent = {
      id: data.id,
      messageId: data.messageId,
      callId: data.callId,
      tool: data.tool,
      status: data.status,
      displayType: data.displayType,
      title: data.title,
      data: data.data || {},
      timestamp: Date.now(),
    };

    const existingIndex = sessionState.toolEvents.findIndex((t) => t.id === toolEvent.id);
    if (existingIndex >= 0) {
      sessionState.toolEvents = [...sessionState.toolEvents];
      sessionState.toolEvents[existingIndex] = toolEvent;
    } else {
      sessionState.toolEvents = [...sessionState.toolEvents, toolEvent];
    }

    // Handle diff/edit tools
    if (
      (data.displayType === 'diff' || data.tool === 'edit' || data.tool === 'patch') &&
      data.status === 'completed' &&
      data.data?.filePath
    ) {
      const diffContent = data.data.diff || data.data.patch || '';
      if (diffContent) {
        const fileDiff: FileDiff = {
          id: `diff-${data.id}`,
          path: data.data.filePath,
          operation: 'modified',
          summary: {
            added: data.data.additions || 0,
            removed: data.data.deletions || 0,
          },
          hunks: [],
          raw: diffContent,
          timestamp: Date.now(),
        };

        const existingDiffIndex = sessionState.fileDiffs.findIndex((d) => d.path === fileDiff.path);
        if (existingDiffIndex >= 0) {
          sessionState.fileDiffs = [...sessionState.fileDiffs];
          sessionState.fileDiffs[existingDiffIndex] = fileDiff;
        } else {
          sessionState.fileDiffs = [...sessionState.fileDiffs, fileDiff];
        }
      }
    }

    sessionState.isAgentWorking = true;

    // --- Inline blocks: all tool calls get an indicator ---
    {
      const toolDetail = extractToolDetail(data);
      const toolInput = extractToolInput(data);
      const toolItem = { name: data.tool, status: data.status, id: data.id, detail: toolDetail, input: toolInput };

      // First: scan ALL existing tools blocks for a matching ID (status update for same call)
      let updatedExisting = false;
      const blocks = [...sessionState.inlineBlocks];
      for (let i = 0; i < blocks.length; i++) {
        const blk = blocks[i];
        if (blk.type === 'tools') {
          const existingIdx = blk.items.findIndex((t) => t.id === toolItem.id);
          if (existingIdx >= 0) {
            const updatedItems = [...blk.items];
            updatedItems[existingIdx] = toolItem;
            blocks[i] = { ...blk, items: updatedItems };
            sessionState.inlineBlocks = blocks;
            updatedExisting = true;
            break;
          }
        }
      }

      if (!updatedExisting) {
        // Truly new tool call — freeze text and add to current tools block or
        // start a new one. The freeze MUST live inside this branch: status
        // updates for an already-tracked tool (running → completed) must NOT
        // re-freeze, otherwise the "current text content since last freeze"
        // gets captured a second time and any subsequent text events update
        // the post-tool text block with a sliced-down delta-only fragment
        // (or empty string), wiping the post-tool text from the rendering
        // while message.content still has it. That's the response cutoff bug.
        if (sessionState.lastBlockType === 'text' && sessionState.streamingText) {
          const frozenTotal = sessionState.frozenTextContents.join('');
          const currentTextContent = sessionState.streamingText.slice(frozenTotal.length);
          if (currentTextContent) {
            sessionState.frozenTextContents = [...sessionState.frozenTextContents, currentTextContent];
          }
        }
        if (sessionState.lastBlockType === 'tools') {
          const lastBlock = blocks[blocks.length - 1];
          if (lastBlock && lastBlock.type === 'tools') {
            const updatedItems = [...lastBlock.items, toolItem];
            blocks[blocks.length - 1] = { ...lastBlock, items: updatedItems };
            sessionState.inlineBlocks = blocks;
          }
        } else {
          sessionState.inlineBlocks = [...sessionState.inlineBlocks, { type: 'tools', items: [toolItem] }];
        }
        sessionState.lastBlockType = 'tools';
      }
      syncInlineBlocksToMessages(sessionState);
    }

    // Insert MCP card as an inline block right after its tool block.
    // Skip generative_ui apps that have a markerId — those render inline
    // via the {ui_card:ID} marker in the text block instead.
    if (
      data.displayType === 'mcp_app' &&
      (data.status === 'completed' || data.data?.appType === 'image_gen')
    ) {
      const app = toMcpApp(toolEvent);
      if (app.appType === 'generative_ui' && app.markerId) {
        syncInlineBlocksToMessages(sessionState);
        syncToolEventsToMessages(sessionState);
        syncMcpAppEventsToMessages(sessionState);
        syncActiveAfterTool(sessionId, sessionState);
        return;
      }
      const blocks = sessionState.inlineBlocks;
      // Check if an mcp_card block for this tool already exists (update it)
      let mcpUpdated = false;
      for (let i = 0; i < blocks.length; i++) {
        const blk = blocks[i];
        if (blk.type === 'mcp_card' && blk.toolEventId === data.id) {
          sessionState.inlineBlocks = [...blocks];
          sessionState.inlineBlocks[i] = { type: 'mcp_card', app, toolEventId: data.id };
          mcpUpdated = true;
          break;
        }
      }
      // Insert new mcp_card block right after the tool block that contains this tool
      if (!mcpUpdated) {
        const newBlocks = [...blocks];
        let insertIdx = newBlocks.length; // default: append at end
        for (let i = 0; i < newBlocks.length; i++) {
          const blk = newBlocks[i];
          if (blk.type === 'tools' && blk.items.some((t) => t.id === data.id)) {
            insertIdx = i + 1;
            break;
          }
        }
        newBlocks.splice(insertIdx, 0, { type: 'mcp_card', app, toolEventId: data.id });
        sessionState.inlineBlocks = newBlocks;
      }
      syncInlineBlocksToMessages(sessionState);
    }

    syncToolEventsToMessages(sessionState);
    syncMcpAppEventsToMessages(sessionState);
    syncActiveAfterTool(sessionId, sessionState);
  }, []);

  const processFileChangeEvent = useCallback((sessionId: string, data: SSEFileChangeEvent) => {
    let s = mapRef.current.get(sessionId);
    if (!s) {
      mapRef.current.set(sessionId, createEmptyState());
      s = mapRef.current.get(sessionId)!;
    }

    if (!data.path) return;

    const fileDiff: FileDiff = {
      id: `diff-${Date.now()}-${data.path}`,
      path: data.path,
      operation: data.operation || 'modified',
      summary: data.summary || { added: 0, removed: 0 },
      hunks: data.hunks || [],
      raw: data.raw,
      timestamp: Date.now(),
    };

    const existingIndex = s.fileDiffs.findIndex((d) => d.path === fileDiff.path);
    if (existingIndex >= 0) {
      s.fileDiffs = [...s.fileDiffs];
      s.fileDiffs[existingIndex] = fileDiff;
    } else {
      s.fileDiffs = [...s.fileDiffs, fileDiff];
    }

    if (isActive(sessionId) && syncRef.current) {
      syncRef.current.setFileDiffs(s.fileDiffs);
    }
  }, []);

  const processIdleEvent = useCallback((sessionId: string) => {
    const s = mapRef.current.get(sessionId);
    if (!s) return;

    s.isAgentWorking = false;
    s.isLoading = false;
    s.currentMessageId = null;

    // Clear accumulation state for next message
    s.currentReasoning = null;
    s.textParts.clear();
    s.currentTextMessageId = null;
    s.previousStreamsText = '';
    s.inlineBlocks = [];
    s.lastBlockType = null;
    s.frozenTextContents = [];
    s.activeAgent = null;

    // Final MCP app sync (remotion deferred until idle)
    syncMcpAppEventsToMessages(s);

    // Strip any mcpApp still stuck in `running`/`pending` — the agent turn just
    // ended, anything that hasn't completed by now never will. This kills the
    // "loading shimmer forever" bug for image_gen and any future card types
    // that show a transient placeholder.
    sanitizePendingMcpApps(s);

    markMessageComplete(s);
    syncActiveAfterIdle(sessionId, s);
  }, []);

  const processThinkingComplete = useCallback((sessionId: string) => {
    const s = mapRef.current.get(sessionId);
    if (!s) return;
    s.isThinkingComplete = true;
    if (isActive(sessionId) && syncRef.current) {
      syncRef.current.setIsThinkingComplete(true);
    }
  }, []);

  const processAgentSwitch = useCallback((sessionId: string, agentName: string) => {
    let s = mapRef.current.get(sessionId);
    if (!s) {
      mapRef.current.set(sessionId, createEmptyState());
      s = mapRef.current.get(sessionId)!;
    }

    reopenLastAgentMessage(s);

    s.activeAgent = agentName;

    // Don't add a duplicate inline block if the last block is already this agent
    const lastBlock = s.inlineBlocks[s.inlineBlocks.length - 1];
    if (lastBlock && lastBlock.type === 'agent_switch' && lastBlock.agentName === agentName) {
      return;
    }

    // Freeze text if transitioning from text
    if (s.lastBlockType === 'text' && s.streamingText) {
      const frozenTotal = s.frozenTextContents.join('');
      const currentTextContent = s.streamingText.slice(frozenTotal.length);
      if (currentTextContent) {
        s.frozenTextContents = [...s.frozenTextContents, currentTextContent];
      }
    }

    const info = getAgentInfo(agentName);
    s.inlineBlocks = [...s.inlineBlocks, {
      type: 'agent_switch',
      agentName,
      displayName: info.displayName,
      color: info.color,
    }];
    s.lastBlockType = 'agent_switch';
    s.isAgentWorking = true;

    syncInlineBlocksToMessages(s);
    syncActiveAfterStream(sessionId, s);
  }, []);

  const processAgentSubtask = useCallback((sessionId: string, agentName: string, description: string) => {
    let s = mapRef.current.get(sessionId);
    if (!s) {
      mapRef.current.set(sessionId, createEmptyState());
      s = mapRef.current.get(sessionId)!;
    }

    reopenLastAgentMessage(s);

    s.activeAgent = agentName;

    // Freeze text if transitioning from text
    if (s.lastBlockType === 'text' && s.streamingText) {
      const frozenTotal = s.frozenTextContents.join('');
      const currentTextContent = s.streamingText.slice(frozenTotal.length);
      if (currentTextContent) {
        s.frozenTextContents = [...s.frozenTextContents, currentTextContent];
      }
    }

    const info = getAgentInfo(agentName);
    s.inlineBlocks = [...s.inlineBlocks, {
      type: 'agent_switch',
      agentName,
      displayName: info.displayName,
      color: info.color,
      description,
    }];
    s.lastBlockType = 'agent_switch';
    s.isAgentWorking = true;

    syncInlineBlocksToMessages(s);
    syncActiveAfterStream(sessionId, s);
  }, []);

  const processError = useCallback((sessionId: string, _message: string) => {
    const s = mapRef.current.get(sessionId);
    if (!s) return;
    s.isAgentWorking = false;

    // Stop the in-flight assistant bubble immediately. Without this, the
    // streaming cursor keeps blinking until session.idle finally arrives —
    // which can be several seconds and looks like a frozen loop. The bubble
    // still shows whatever partial text we received plus the interrupted
    // footer; the banner conveys the specific cause (rate limit vs quota).
    if (s.messages.length > 0) {
      const lastIndex = s.messages.length - 1;
      const lastMsg = s.messages[lastIndex];
      if (lastMsg.role === 'agent' && (lastMsg.isStreaming || !lastMsg.status)) {
        s.messages = [...s.messages];
        s.messages[lastIndex] = {
          ...lastMsg,
          isStreaming: false,
          status: 'interrupted',
        };
      }
    }

    if (isActive(sessionId) && syncRef.current) {
      syncRef.current.setIsAgentWorking(false);
      syncRef.current.setMessages(s.messages);
    }
  }, []);

  /** Store the model selection for a session */
  const setSessionModel = useCallback((sessionId: string, model: SelectedModel | null) => {
    const s = mapRef.current.get(sessionId);
    if (s) s.selectedModel = model;
  }, []);

  /** Read the stored model selection for a session */
  const getSessionModel = useCallback((sessionId: string): SelectedModel | null => {
    return mapRef.current.get(sessionId)?.selectedModel ?? null;
  }, []);

  /** Reset SSE accumulation state for a session (used on resetState) */
  const resetSessionSSE = useCallback((sessionId: string) => {
    const s = mapRef.current.get(sessionId);
    if (!s) return;
    // Strip stuck running mcpApps from messages BEFORE wiping toolEvents — once
    // toolEvents is cleared, sanitize can't cross-reference. Mid-stream cancels
    // would otherwise leave a frozen shimmer on the visible message.
    sanitizePendingMcpApps(s);
    s.streamingText = '';
    s.currentMessageId = null;
    s.isAgentWorking = false;
    s.isThinkingComplete = false;
    s.thinkingSteps = [];
    s.toolEvents = [];
    s.fileDiffs = [];
    s.currentReasoning = null;
    s.textParts.clear();
    s.currentTextMessageId = null;
    s.previousStreamsText = '';
    s.inlineBlocks = [];
    s.lastBlockType = null;
    s.frozenTextContents = [];
    s.activeAgent = null;
  }, []);

  return {
    // Registration
    setActiveSession,
    setActiveSessionId,
    // State access
    getState,
    initSession,
    removeSession,
    saveScrollPosition,
    getScrollPosition,
    getScrollAnchor,
    clearAll,
    setMessages,
    setSessionState,
    pushToReact,
    resetSessionSSE,
    setSessionModel,
    getSessionModel,
    // Event processors
    processStreamEvent,
    processReasoningEvent,
    processToolEvent,
    processFileChangeEvent,
    processIdleEvent,
    processThinkingComplete,
    processAgentSwitch,
    processAgentSubtask,
    processError,
  };
};

export type SessionStore = ReturnType<typeof useSessionStore>;
