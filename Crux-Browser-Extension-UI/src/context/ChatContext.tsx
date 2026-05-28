import {
  createContext,
  useContext,
  useReducer,
  useCallback,
  useEffect,
  useRef,
  type ReactNode,
} from 'react';
import { useAgentAPI } from '../hooks/useAgentAPI';
import { useAgentSSE } from '../hooks/useAgentSSE';
import { APIError } from '../lib/api';
import { DEFAULT_PROJECT_ID } from '../lib/constants';
import type { Engine } from '../types/api';
import type { Message, InlineBlock, ChatImage, ToolItem, ThinkingStep, SSEMessageData, SSEStatusData, SSEReasoningData } from '../types/chat';
import * as userStorage from '../lib/userStorage';
import { buildThinkingSteps } from '../lib/reasoning';
import { buildInlineBlocksFromParts } from '../lib/partsToBlocks';

// ── Browser automation glow helpers ──
// The sidepanel runs in Chrome extension context where `chrome` is available.
// We access it via globalThis to avoid TypeScript errors (no @types/chrome).
const _chrome = (globalThis as any).chrome as any | undefined;

/** Provider glow colors — keyed by engine ID (matches providers.ts keys).
 *  Mirrors the desktop app's PROVIDER_ARC_COLORS from OverlayInputBox.tsx.
 *  Google uses a 4-color array; all others use a single hex string.
 */
const PROVIDER_GLOW_COLORS: Record<string, string | string[]> = {
  codex:      '#FFFFFF',                                       // OpenAI — white
  claude:     '#D97757',                                       // Anthropic — warm terracotta
  gemini:     ['#F14336', '#FBBB00', '#28B446', '#518EF8'],    // Google — 4-color
  grok:       '#736CD3',                                       // Grok — mauve purple
  groq:       '#f3f3ee',                                       // Groq — off-white
  openrouter: '#7375f2',                                       // OpenRouter — indigo
};

const DEFAULT_GLOW_COLOR = '#B9E0A6';

/** Send glow on/off message to all tabs, with provider color. */
function broadcastGlow(active: boolean, color?: string | string[]): void {
  try {
    if (!_chrome?.tabs?.query) return;
    _chrome.tabs.query({}).then((tabs: any[]) => {
      for (const tab of tabs) {
        if (tab.id != null) {
          _chrome.tabs.sendMessage(tab.id, {
            type: 'CRUX_AUTOMATION_GLOW',
            active,
            color: active ? (color || DEFAULT_GLOW_COLOR) : undefined,
          }).catch(() => {});
        }
      }
    }).catch(() => {});
  } catch {
    // Not in extension context (e.g. dev mode in regular browser)
  }
}

/** Resolve the glow color for the currently selected engine. */
function resolveGlowColor(engineId: string | undefined): string | string[] {
  if (!engineId) return DEFAULT_GLOW_COLOR;
  return PROVIDER_GLOW_COLORS[engineId] || DEFAULT_GLOW_COLOR;
}

function isBrowserTool(toolName: string): boolean {
  return toolName.includes('chrome_');
}

// ── State ──
interface ChatState {
  sessionId: string | null;
  engines: Engine[];
  selectedEngine: { engineId: string; modelId: string } | null;
  messages: Message[];
  isStreaming: boolean;
  /** True from the moment the user clicks Stop until the backend acknowledges
   *  (status: cancelled) or a safety timeout elapses. Keeps the Stop button
   *  visible with a spinner so a second click retries the abort. */
  cancelling: boolean;
  activeRequestId: string | null;
  error: string | null;
  errorTone: 'error' | 'warning' | null;
  // Block accumulation tracking
  lastBlockType: 'reasoning' | 'tools' | 'text' | null;
  frozenTextContents: string[]; // array of frozen text segments (like desktop's frozenTextContents)
}

const initialState: ChatState = {
  sessionId: null,
  engines: [],
  selectedEngine: null,
  messages: [],
  isStreaming: false,
  cancelling: false,
  activeRequestId: null,
  error: null,
  errorTone: null,
  lastBlockType: null,
  frozenTextContents: [],
};

// ── Actions ──
type Action =
  | { type: 'SET_SESSION'; sessionId: string }
  | { type: 'SET_ENGINES'; engines: Engine[] }
  | { type: 'SET_ENGINE'; engineId: string; modelId: string }
  | { type: 'ADD_USER_MESSAGE'; message: Message }
  | { type: 'START_ASSISTANT'; id: string }
  | { type: 'UPDATE_TEXT'; content: string }
  | { type: 'UPSERT_TOOL'; tool: ToolItem }
  | { type: 'UPDATE_REASONING'; steps: ThinkingStep[] }
  | { type: 'SET_STREAMING'; isStreaming: boolean }
  | { type: 'SET_REQUEST_ID'; requestId: string | null }
  | { type: 'SET_ERROR'; error: string | null; tone?: 'error' | 'warning' }
  | { type: 'START_CANCEL' }
  | { type: 'MARK_COMPLETE' }
  | { type: 'LOAD_SESSION'; sessionId: string; messages: Message[] }
  | { type: 'RESET' };

function updateLastAssistant(messages: Message[], updater: (msg: Message) => Message): Message[] {
  const result = [...messages];
  for (let i = result.length - 1; i >= 0; i--) {
    if (result[i].role === 'assistant') {
      result[i] = updater(result[i]);
      break;
    }
  }
  return result;
}

/** Freeze current text content into frozenTextContents array when transitioning away from text */
function freezeText(state: ChatState): string[] {
  if (state.lastBlockType !== 'text') return state.frozenTextContents;

  const lastMsg = state.messages[state.messages.length - 1];
  if (!lastMsg || lastMsg.role !== 'assistant') return state.frozenTextContents;

  const frozenTotal = state.frozenTextContents.join('');
  const currentTextContent = lastMsg.content.slice(frozenTotal.length);
  if (currentTextContent) {
    return [...state.frozenTextContents, currentTextContent];
  }
  return state.frozenTextContents;
}

function reducer(state: ChatState, action: Action): ChatState {
  switch (action.type) {
    case 'SET_SESSION':
      return { ...state, sessionId: action.sessionId };
    case 'SET_ENGINES':
      return { ...state, engines: action.engines };
    case 'SET_ENGINE':
      return { ...state, selectedEngine: { engineId: action.engineId, modelId: action.modelId } };
    case 'ADD_USER_MESSAGE':
      return { ...state, messages: [...state.messages, action.message] };

    case 'START_ASSISTANT': {
      const msg: Message = {
        id: action.id,
        role: 'assistant',
        content: '',
        isStreaming: true,
        isFinal: false,
        inlineBlocks: [],
        createdAt: new Date().toISOString(),
      };
      return {
        ...state,
        messages: [...state.messages, msg],
        isStreaming: true,
        lastBlockType: null,
        frozenTextContents: [],
      };
    }

    case 'UPDATE_TEXT': {
      const fullText = action.content;
      const isNewTextBlock = state.lastBlockType !== 'text';
      const frozenTotal = state.frozenTextContents.join('');
      const currentText = fullText.slice(frozenTotal.length);

      const msgs = updateLastAssistant(state.messages, (m) => {
        const blocks = [...(m.inlineBlocks || [])];

        if (isNewTextBlock) {
          // Create NEW text block (after reasoning/tools)
          blocks.push({ type: 'text', content: currentText });
        } else {
          // Update LAST text block
          const lastIdx = blocks.length - 1;
          if (lastIdx >= 0 && blocks[lastIdx].type === 'text') {
            blocks[lastIdx] = { type: 'text', content: currentText };
          } else {
            blocks.push({ type: 'text', content: currentText });
          }
        }
        return { ...m, content: fullText, inlineBlocks: blocks };
      });
      return { ...state, messages: msgs, lastBlockType: 'text' };
    }

    case 'UPSERT_TOOL': {
      // Freeze current text if transitioning from text to tools
      const frozen = freezeText(state);

      const msgs = updateLastAssistant(state.messages, (m) => {
        const blocks = [...(m.inlineBlocks || [])];

        // Scan ALL blocks for matching tool ID (status update)
        let found = false;
        for (let i = 0; i < blocks.length; i++) {
          const b = blocks[i];
          if (b.type === 'tools') {
            const idx = b.items.findIndex((t) => t.id === action.tool.id);
            if (idx >= 0) {
              const items = [...b.items];
              const existing = items[idx];
              // Preserve enriched data from earlier completed event if new update lacks it
              items[idx] = {
                ...action.tool,
                webSearchImages: action.tool.webSearchImages || existing.webSearchImages,
                webSearchResults: action.tool.webSearchResults || existing.webSearchResults,
                webSearchQuery: action.tool.webSearchQuery || existing.webSearchQuery,
                screenshotDataUrl: action.tool.screenshotDataUrl || existing.screenshotDataUrl,
              };
              blocks[i] = { type: 'tools', items };
              found = true;
              break;
            }
          }
        }

        if (!found) {
          if (state.lastBlockType === 'tools') {
            // Append to last tools block
            const lastIdx = blocks.length - 1;
            if (lastIdx >= 0 && blocks[lastIdx].type === 'tools') {
              const existing = blocks[lastIdx] as { type: 'tools'; items: ToolItem[] };
              blocks[lastIdx] = { type: 'tools', items: [...existing.items, action.tool] };
            } else {
              blocks.push({ type: 'tools', items: [action.tool] });
            }
          } else {
            // Create new tools block
            blocks.push({ type: 'tools', items: [action.tool] });
          }
        }
        return { ...m, inlineBlocks: blocks };
      });
      return { ...state, messages: msgs, lastBlockType: 'tools', frozenTextContents: frozen };
    }

    case 'UPDATE_REASONING': {
      // Freeze current text if transitioning from text to reasoning
      const frozen = freezeText(state);

      const msgs = updateLastAssistant(state.messages, (m) => {
        const blocks = [...(m.inlineBlocks || [])];

        // Check if we should update existing reasoning block (by step ID)
        const firstStepId = action.steps[0]?.id;
        let existingIdx = -1;
        if (firstStepId) {
          existingIdx = blocks.findIndex(
            (b) => b.type === 'reasoning' && b.steps.length > 0 && b.steps[0].id === firstStepId,
          );
        }

        if (existingIdx >= 0) {
          // Update existing reasoning block (resuming after tool)
          blocks[existingIdx] = { type: 'reasoning', steps: action.steps };
        } else if (state.lastBlockType === 'reasoning') {
          // Update last reasoning block
          const lastIdx = blocks.length - 1;
          if (lastIdx >= 0 && blocks[lastIdx].type === 'reasoning') {
            blocks[lastIdx] = { type: 'reasoning', steps: action.steps };
          } else {
            blocks.push({ type: 'reasoning', steps: action.steps });
          }
        } else {
          // Create new reasoning block
          blocks.push({ type: 'reasoning', steps: action.steps });
        }
        return { ...m, inlineBlocks: blocks };
      });
      return { ...state, messages: msgs, lastBlockType: 'reasoning', frozenTextContents: frozen };
    }

    case 'SET_STREAMING':
      return { ...state, isStreaming: action.isStreaming };
    case 'SET_REQUEST_ID':
      return { ...state, activeRequestId: action.requestId };

    case 'START_CANCEL':
      // Don't flip isStreaming yet — we want the Stop button to stay visible
      // (with a spinner) until the backend acks. If the ack never comes, the
      // cancellation timeout in cancelGeneration will fire MARK_COMPLETE.
      return { ...state, cancelling: true };

    case 'MARK_COMPLETE': {
      const msgs = updateLastAssistant(state.messages, (m) => ({
        ...m, isStreaming: false, isFinal: true,
      }));
      // Keep activeRequestId around so a second Stop click can retry the
      // cancel against the same request. It's overwritten on the next
      // sendMessage via SET_REQUEST_ID, so there's no staleness risk.
      return {
        ...state,
        messages: msgs,
        isStreaming: false,
        cancelling: false,
        lastBlockType: null,
        frozenTextContents: [],
      };
    }

    case 'LOAD_SESSION':
      return {
        ...state,
        sessionId: action.sessionId,
        messages: action.messages,
        isStreaming: false,
        cancelling: false,
        activeRequestId: null,
        error: null,
        lastBlockType: null,
        frozenTextContents: [],
      };

    case 'RESET':
      return { ...initialState, engines: state.engines, selectedEngine: state.selectedEngine };

    case 'SET_ERROR':
      return {
        ...state,
        error: action.error,
        errorTone: action.error ? (action.tone || 'error') : null,
        isStreaming: false,
      };

    default:
      return state;
  }
}

// ── Context ──
interface ChatContextValue extends ChatState {
  sendMessage: (text: string, imageFiles?: File[]) => Promise<void>;
  cancelGeneration: () => Promise<void>;
  startNewChat: () => Promise<void>;
  setEngine: (engineId: string, modelId: string) => void;
  loadEngines: () => Promise<void>;
  loadSession: (sessionId: string) => Promise<void>;
  deleteSession: (sessionId: string) => Promise<void>;
  clearError: () => void;
}

const ChatContext = createContext<ChatContextValue>(null!);

export function ChatProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, initialState);
  const api = useAgentAPI();
  const sendingRef = useRef(false);
  const lastUserMsgRef = useRef<string>('');

  // SSE handlers
  const handleSSEMessage = useCallback((data: SSEMessageData) => {
    if (data.messageType === 'tool_use' && data.metadata?.tool) {
      const webSearch = (data.metadata as any).webSearch;
      const screenshotDataUrl = (data.metadata as any).screenshotDataUrl as string | undefined;
      dispatch({
        type: 'UPSERT_TOOL',
        tool: {
          id: data.id || `tool-${Date.now()}`,
          tool: data.metadata.tool,
          title: data.metadata.title || data.metadata.tool,
          status: data.metadata.status || 'running',
          input: data.metadata.input as Record<string, unknown> | undefined,
          output: data.metadata.output as Record<string, unknown> | undefined,
          ...(webSearch ? {
            webSearchImages: webSearch.images,
            webSearchResults: webSearch.results,
            webSearchQuery: webSearch.query,
          } : {}),
          ...(screenshotDataUrl ? { screenshotDataUrl } : {}),
        },
      });
    } else if (data.role === 'assistant' && data.content !== undefined) {
      if (data.content.trim() === lastUserMsgRef.current.trim()) return;
      if (data.isFinal && !data.content) return;
      dispatch({ type: 'UPDATE_TEXT', content: data.content });
    }
  }, []);

  const handleSSEStatus = useCallback((data: SSEStatusData) => {
    if (data.status === 'completed' || data.status === 'cancelled') {
      dispatch({ type: 'MARK_COMPLETE' });
    }
  }, []);

  const handleSSEReasoning = useCallback((data: SSEReasoningData) => {
    if (!data.text) return;
    const steps = buildThinkingSteps(data.id || 'msg', data.text);
    if (steps.length > 0) {
      dispatch({ type: 'UPDATE_REASONING', steps });
    }
  }, []);

  const handleSSEError = useCallback((data: { error: string; code?: string }) => {
    const isBrowserBusy = data.code === 'browser_busy' || /chrome is currently being used/i.test(data.error || '');
    dispatch({ type: 'SET_ERROR', error: data.error, tone: isBrowserBusy ? 'warning' : 'error' });
  }, []);

  useAgentSSE(state.sessionId, {
    onMessage: handleSSEMessage,
    onStatus: handleSSEStatus,
    onReasoning: handleSSEReasoning,
    onError: handleSSEError,
  });

  // ── Browser automation glow control ──
  // Once any chrome_* tool fires, glow stays ON continuously until the
  // entire automation task finishes (isStreaming → false).
  // Color is resolved from the currently selected engine/provider.
  const glowActiveRef = useRef(false);
  const glowColorRef = useRef<string | string[]>(DEFAULT_GLOW_COLOR);
  const cancelRef = useRef<() => void>(() => {});

  useEffect(() => {
    // Streaming ended (task done / cancelled / error) → turn glow OFF
    if (!state.isStreaming) {
      if (glowActiveRef.current) {
        glowActiveRef.current = false;
        broadcastGlow(false);
      }
      return;
    }

    // Already glowing — stay on, nothing to do until task finishes
    if (glowActiveRef.current) return;

    // Check if any browser tool has appeared (any status — even completed)
    const lastMsg = state.messages[state.messages.length - 1];
    if (lastMsg?.role === 'assistant' && lastMsg.inlineBlocks) {
      for (const block of lastMsg.inlineBlocks) {
        if (block.type === 'tools' && block.items.some((t) => isBrowserTool(t.tool))) {
          const color = resolveGlowColor(state.selectedEngine?.engineId);
          glowColorRef.current = color;
          glowActiveRef.current = true;
          broadcastGlow(true, color);
          return;
        }
      }
    }
  }, [state.messages, state.isStreaming, state.selectedEngine]);

  // Listen for CRUX_STOP_AUTOMATION from the content script stop button,
  // and CRUX_GET_GLOW_STATE queries from newly loaded pages.
  useEffect(() => {
    if (!_chrome?.runtime?.onMessage) return;

    const handler = (message: any, _sender: any, sendResponse: any) => {
      if (message?.type === 'CRUX_STOP_AUTOMATION') {
        cancelRef.current();
      } else if (message?.type === 'CRUX_GET_GLOW_STATE') {
        sendResponse({ active: glowActiveRef.current, color: glowColorRef.current });
      }
      return false; // synchronous
    };

    _chrome.runtime.onMessage.addListener(handler);
    return () => {
      try { _chrome.runtime.onMessage.removeListener(handler); } catch {}
    };
  }, []);

  // Load engines on mount
  const loadEngines = useCallback(async () => {
    try {
      const { engines } = await api.getEngines();
      dispatch({ type: 'SET_ENGINES', engines });
      if (engines.length > 0 && !state.selectedEngine) {
        // Try to restore last selected engine/model from localStorage
        let restored = false;
        try {
          const saved = userStorage.getItem('crux-ext-engine');
          if (saved) {
            const { engineId, modelId } = JSON.parse(saved);
            const engine = engines.find(e => e.id === engineId);
            const model = engine?.models.find(m => m.id === modelId);
            if (engine && model) {
              dispatch({ type: 'SET_ENGINE', engineId, modelId });
              restored = true;
            }
          }
        } catch {}

        if (!restored) {
          const first = engines[0];
          const firstModel = first.models[0];
          if (firstModel) {
            dispatch({ type: 'SET_ENGINE', engineId: first.id, modelId: firstModel.id });
          }
        }
      }
    } catch {
      // engines will be empty
    }
  }, [api, state.selectedEngine]);

  useEffect(() => {
    loadEngines();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-fetch engines when a different user logs in, or when the local backend
  // transitions from offline → online (desktop app came back up). Without the
  // second listener the engines list would stay empty from the initial 503.
  useEffect(() => {
    const handleReload = () => {
      loadEngines();
    };
    window.addEventListener('user-storage-ready', handleReload);
    window.addEventListener('backend-online', handleReload);
    return () => {
      window.removeEventListener('user-storage-ready', handleReload);
      window.removeEventListener('backend-online', handleReload);
    };
  }, [loadEngines]);

  // Send message
  const sendMessage = useCallback(async (text: string, imageFiles?: File[]) => {
    if (sendingRef.current || (!text.trim() && (!imageFiles || imageFiles.length === 0))) return;
    sendingRef.current = true;

    try {
      let sid = state.sessionId;
      if (!sid) {
        const { session } = await api.createSession(
          DEFAULT_PROJECT_ID,
          state.selectedEngine?.engineId,
        );
        sid = session.id;
        dispatch({ type: 'SET_SESSION', sessionId: sid });
        await new Promise((r) => setTimeout(r, 500));
      }

      lastUserMsgRef.current = text;

      // Upload images and build ChatImage array with data URLs for display
      let chatImages: ChatImage[] | undefined;
      let imageRefs: { id: string; name?: string }[] | undefined;
      if (imageFiles && imageFiles.length > 0) {
        const uploads = await Promise.all(
          imageFiles.map(async (file) => {
            const result = await api.uploadImage(file);
            const url = URL.createObjectURL(file);
            return {
              chatImage: { id: result.id, name: result.originalName, mimeType: result.mimeType, url },
              ref: { id: result.id, name: result.originalName },
            };
          }),
        );
        chatImages = uploads.map((u) => u.chatImage);
        imageRefs = uploads.map((u) => u.ref);
      }

      const userMsg: Message = {
        id: `user-${Date.now()}`,
        role: 'user',
        content: text,
        images: chatImages,
        createdAt: new Date().toISOString(),
      };
      dispatch({ type: 'ADD_USER_MESSAGE', message: userMsg });
      dispatch({ type: 'START_ASSISTANT', id: `assistant-${Date.now()}` });

      const { requestId } = await api.sendMessage(sid, {
        instruction: text,
        cliPreference: state.selectedEngine?.engineId,
        model: state.selectedEngine?.modelId,
        images: imageRefs,
      });
      dispatch({ type: 'SET_REQUEST_ID', requestId });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to send';
      const isBrowserBusy = err instanceof APIError && err.code === 'browser_busy';
      dispatch({ type: 'SET_ERROR', error: message, tone: isBrowserBusy ? 'warning' : 'error' });
    } finally {
      sendingRef.current = false;
    }
  }, [state.sessionId, state.selectedEngine, api]);

  const cancelGeneration = useCallback(async () => {
    if (!state.sessionId || !state.activeRequestId) return;
    const sessionId = state.sessionId;
    const requestId = state.activeRequestId;

    // Show a spinner on the Stop button until the backend acks (usually <300ms).
    // Previously this flipped isStreaming to false immediately, which meant
    // silent cancel failures left the backend running while the UI looked
    // done — and the user couldn't retry Stop because activeRequestId was
    // cleared. Await the fetch so failures are visible and retries work.
    dispatch({ type: 'START_CANCEL' });

    // Safety timeout: if the backend doesn't answer within 5s, fall through
    // to MARK_COMPLETE so the input doesn't hang. The backend is still
    // running but at least the UI isn't stuck.
    const timer = setTimeout(() => {
      dispatch({ type: 'MARK_COMPLETE' });
    }, 5000);

    try {
      await api.cancelRequest(sessionId, requestId);
    } catch (err) {
      // Log so diagnosis isn't silent. status: cancelled SSE event would
      // still fire MARK_COMPLETE if the backend did process the abort.
      console.warn('[chat] cancel failed:', err);
    } finally {
      clearTimeout(timer);
      dispatch({ type: 'MARK_COMPLETE' });
    }
  }, [state.sessionId, state.activeRequestId, api]);

  // Keep cancelRef in sync so the content script stop button always calls the latest version
  cancelRef.current = cancelGeneration;

  const startNewChat = useCallback(async () => {
    dispatch({ type: 'RESET' });
  }, []);

  // Load historical session — reconstruct inlineBlocks from parts
  const loadSession = useCallback(async (sessionId: string) => {
    try {
      const { messages } = await api.getHistory(sessionId);
      const mapped: Message[] = (messages as any[]).map((m) => {
        const parts = m.parts || [];
        let inlineBlocks: InlineBlock[] | undefined;

        if (m.role === 'assistant' && parts.length > 0) {
          inlineBlocks = buildInlineBlocksFromParts(m.id, parts);
        } else if (m.role === 'assistant' && m.content) {
          inlineBlocks = [{ type: 'text', content: m.content }];
        }

        // Images are enriched by the backend with base64 data URLs
        let images: ChatImage[] | undefined;
        if (m.role === 'user' && m.images && Array.isArray(m.images)) {
          images = m.images.map((img: any) => ({
            id: img.id,
            name: img.name || '',
            mimeType: img.mimeType || 'image/png',
            url: img.url,
          }));
        }

        return {
          id: m.id,
          role: m.role === 'user' ? 'user' as const : 'assistant' as const,
          content: m.content || m.final_text || m.finalText || '',
          images,
          isStreaming: false,
          isFinal: true,
          inlineBlocks,
          createdAt: m.createdAt || m.created_at || new Date().toISOString(),
        };
      });
      dispatch({ type: 'LOAD_SESSION', sessionId, messages: mapped });
    } catch (err) {
      dispatch({ type: 'SET_ERROR', error: err instanceof Error ? err.message : 'Failed to load session' });
    }
  }, [api]);

  const deleteSession = useCallback(async (sessionId: string) => {
    try {
      await api.deleteSession(sessionId);
      if (state.sessionId === sessionId) {
        dispatch({ type: 'RESET' });
      }
    } catch {
      // ignore
    }
  }, [api, state.sessionId]);

  const setEngine = useCallback((engineId: string, modelId: string) => {
    dispatch({ type: 'SET_ENGINE', engineId, modelId });
    userStorage.setItem('crux-ext-engine', JSON.stringify({ engineId, modelId }));
  }, []);

  const clearError = useCallback(() => {
    dispatch({ type: 'SET_ERROR', error: null });
  }, []);

  const value: ChatContextValue = {
    ...state,
    sendMessage,
    cancelGeneration,
    startNewChat,
    setEngine,
    loadEngines,
    loadSession,
    deleteSession,
    clearError,
  };

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}

export function useChat() {
  return useContext(ChatContext);
}
