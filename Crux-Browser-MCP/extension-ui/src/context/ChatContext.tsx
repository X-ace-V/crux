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
import { DEFAULT_PROJECT_ID } from '../lib/constants';
import type { Engine } from '../types/api';
import type { Message, InlineBlock, ToolItem, ThinkingStep, SSEMessageData, SSEStatusData, SSEReasoningData } from '../types/chat';
import { buildThinkingSteps } from '../lib/reasoning';

// ── State ──
interface ChatState {
  sessionId: string | null;
  engines: Engine[];
  selectedEngine: { engineId: string; modelId: string } | null;
  messages: Message[];
  isStreaming: boolean;
  activeRequestId: string | null;
  error: string | null;
}

const initialState: ChatState = {
  sessionId: null,
  engines: [],
  selectedEngine: null,
  messages: [],
  isStreaming: false,
  activeRequestId: null,
  error: null,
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
  | { type: 'SET_ERROR'; error: string | null }
  | { type: 'MARK_COMPLETE' }
  | { type: 'RESET' };

/**
 * Rebuild inlineBlocks from scratch when text or tools update.
 * This ensures proper interleaving: tools that arrived before text
 * appear before the text block; tools after appear after.
 */
function rebuildBlocks(existing: InlineBlock[], textContent: string): InlineBlock[] {
  // Keep all non-text blocks as-is, update/add the text block at the end
  const nonText = existing.filter((b) => b.type !== 'text');
  if (textContent) {
    return [...nonText, { type: 'text', content: textContent }];
  }
  return nonText;
}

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
      return { ...state, messages: [...state.messages, msg], isStreaming: true };
    }

    case 'UPDATE_TEXT': {
      const msgs = updateLastAssistant(state.messages, (m) => {
        const blocks = rebuildBlocks(m.inlineBlocks || [], action.content);
        return { ...m, content: action.content, inlineBlocks: blocks };
      });
      return { ...state, messages: msgs };
    }

    case 'UPSERT_TOOL': {
      const msgs = updateLastAssistant(state.messages, (m) => {
        const blocks = [...(m.inlineBlocks || [])];
        // Find existing tools block containing this tool ID
        let found = false;
        for (let i = 0; i < blocks.length; i++) {
          const b = blocks[i];
          if (b.type === 'tools') {
            const idx = b.items.findIndex((t) => t.id === action.tool.id);
            if (idx >= 0) {
              // Update existing tool status
              const items = [...b.items];
              items[idx] = action.tool;
              blocks[i] = { type: 'tools', items };
              found = true;
              break;
            }
          }
        }
        if (!found) {
          // New tool — find last tools block or create one
          const lastToolsIdx = blocks.map((b, i) => b.type === 'tools' ? i : -1).filter(i => i >= 0).pop();
          // Remove trailing text block temporarily
          let textBlock: InlineBlock | null = null;
          if (blocks.length > 0 && blocks[blocks.length - 1].type === 'text') {
            textBlock = blocks.pop()!;
          }
          if (lastToolsIdx !== undefined && lastToolsIdx >= 0 && lastToolsIdx === blocks.length - 1) {
            // Append to existing last tools block
            const existing = blocks[lastToolsIdx] as { type: 'tools'; items: ToolItem[] };
            blocks[lastToolsIdx] = { type: 'tools', items: [...existing.items, action.tool] };
          } else {
            // Create new tools block
            blocks.push({ type: 'tools', items: [action.tool] });
          }
          // Re-add text block at end
          if (textBlock) blocks.push(textBlock);
        }
        return { ...m, inlineBlocks: blocks };
      });
      return { ...state, messages: msgs };
    }

    case 'UPDATE_REASONING': {
      const msgs = updateLastAssistant(state.messages, (m) => {
        const blocks = [...(m.inlineBlocks || [])];
        // Find existing reasoning block and update it
        const rIdx = blocks.findIndex((b) => b.type === 'reasoning');
        if (rIdx >= 0) {
          blocks[rIdx] = { type: 'reasoning', steps: action.steps };
        } else {
          // Insert reasoning before any text block
          const textIdx = blocks.findIndex((b) => b.type === 'text');
          if (textIdx >= 0) {
            blocks.splice(textIdx, 0, { type: 'reasoning', steps: action.steps });
          } else {
            blocks.push({ type: 'reasoning', steps: action.steps });
          }
        }
        return { ...m, inlineBlocks: blocks };
      });
      return { ...state, messages: msgs };
    }

    case 'SET_STREAMING':
      return { ...state, isStreaming: action.isStreaming };
    case 'SET_REQUEST_ID':
      return { ...state, activeRequestId: action.requestId };

    case 'MARK_COMPLETE': {
      const msgs = updateLastAssistant(state.messages, (m) => ({
        ...m, isStreaming: false, isFinal: true,
      }));
      return { ...state, messages: msgs, isStreaming: false, activeRequestId: null };
    }

    case 'RESET':
      return { ...state, messages: [], isStreaming: false, activeRequestId: null, error: null };
    case 'SET_ERROR':
      return { ...state, error: action.error, isStreaming: false };
    default:
      return state;
  }
}

// ── Context ──
interface ChatContextValue extends ChatState {
  sendMessage: (text: string) => Promise<void>;
  cancelGeneration: () => Promise<void>;
  startNewChat: () => Promise<void>;
  setEngine: (engineId: string, modelId: string) => void;
  loadEngines: () => Promise<void>;
}

const ChatContext = createContext<ChatContextValue>(null!);

export function ChatProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, initialState);
  const api = useAgentAPI();
  const sendingRef = useRef(false);

  // Track last user message to filter echoes
  const lastUserMsgRef = useRef<string>('');

  // SSE handlers
  const handleSSEMessage = useCallback((data: SSEMessageData) => {
    if (data.messageType === 'tool_use' && data.metadata?.tool) {
      // Tool call event
      dispatch({
        type: 'UPSERT_TOOL',
        tool: {
          id: data.id || `tool-${Date.now()}`,
          tool: data.metadata.tool,
          title: data.metadata.title || data.metadata.tool,
          status: data.metadata.status || 'running',
          input: data.metadata.input as Record<string, unknown> | undefined,
          output: data.metadata.output as Record<string, unknown> | undefined,
        },
      });
    } else if (data.role === 'assistant' && data.content !== undefined) {
      // Skip if content matches user's last message (echo from backend)
      if (data.content.trim() === lastUserMsgRef.current.trim()) return;
      // Skip empty content on final events (already accumulated via streaming)
      if (data.isFinal && !data.content) return;
      // Text content (full accumulated, not delta)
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

  const handleSSEError = useCallback((data: { error: string }) => {
    dispatch({ type: 'SET_ERROR', error: data.error });
  }, []);

  // Connect SSE
  useAgentSSE(state.sessionId, {
    onMessage: handleSSEMessage,
    onStatus: handleSSEStatus,
    onReasoning: handleSSEReasoning,
    onError: handleSSEError,
  });

  // Load engines on mount
  const loadEngines = useCallback(async () => {
    try {
      const { engines } = await api.getEngines();
      dispatch({ type: 'SET_ENGINES', engines });
      if (engines.length > 0 && !state.selectedEngine) {
        const first = engines[0];
        const firstModel = first.models[0];
        if (firstModel) {
          dispatch({ type: 'SET_ENGINE', engineId: first.id, modelId: firstModel.id });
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

  // Send message
  const sendMessage = useCallback(async (text: string) => {
    if (sendingRef.current || !text.trim()) return;
    sendingRef.current = true;

    try {
      // Create session if needed
      let sid = state.sessionId;
      if (!sid) {
        const { session } = await api.createSession(
          DEFAULT_PROJECT_ID,
          state.selectedEngine?.engineId,
        );
        sid = session.id;
        dispatch({ type: 'SET_SESSION', sessionId: sid });
        // Small delay for SSE to connect
        await new Promise((r) => setTimeout(r, 500));
      }

      // Track for echo filtering
      lastUserMsgRef.current = text;

      // Add user message
      const userMsg: Message = {
        id: `user-${Date.now()}`,
        role: 'user',
        content: text,
        createdAt: new Date().toISOString(),
      };
      dispatch({ type: 'ADD_USER_MESSAGE', message: userMsg });

      // Start assistant placeholder
      dispatch({ type: 'START_ASSISTANT', id: `assistant-${Date.now()}` });

      // Send to backend
      const { requestId } = await api.sendMessage(sid, {
        instruction: text,
        cliPreference: state.selectedEngine?.engineId,
        model: state.selectedEngine?.modelId,
      });
      dispatch({ type: 'SET_REQUEST_ID', requestId });
    } catch (err) {
      dispatch({ type: 'SET_ERROR', error: err instanceof Error ? err.message : 'Failed to send' });
    } finally {
      sendingRef.current = false;
    }
  }, [state.sessionId, state.selectedEngine, api]);

  // Cancel generation
  const cancelGeneration = useCallback(async () => {
    if (!state.sessionId || !state.activeRequestId) return;
    try {
      await api.cancelRequest(state.sessionId, state.activeRequestId);
      dispatch({ type: 'MARK_COMPLETE' });
    } catch {
      // ignore
    }
  }, [state.sessionId, state.activeRequestId, api]);

  // New chat
  const startNewChat = useCallback(async () => {
    if (state.sessionId) {
      try {
        await api.resetSession(state.sessionId);
      } catch {
        // ignore
      }
    }
    dispatch({ type: 'RESET' });
  }, [state.sessionId, api]);

  // Set engine
  const setEngine = useCallback((engineId: string, modelId: string) => {
    dispatch({ type: 'SET_ENGINE', engineId, modelId });
  }, []);

  const value: ChatContextValue = {
    ...state,
    sendMessage,
    cancelGeneration,
    startNewChat,
    setEngine,
    loadEngines,
  };

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}

export function useChat() {
  return useContext(ChatContext);
}
