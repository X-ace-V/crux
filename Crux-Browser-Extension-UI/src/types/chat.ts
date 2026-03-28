export interface ChatImage {
  id: string;
  name: string;
  mimeType: string;
  url?: string; // data URL for display (populated on upload or history load)
}

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  images?: ChatImage[];
  isStreaming?: boolean;
  isFinal?: boolean;
  inlineBlocks?: InlineBlock[];
  createdAt: string;
}

export type InlineBlock =
  | { type: 'text'; content: string }
  | { type: 'tools'; items: ToolItem[] }
  | { type: 'reasoning'; steps: ThinkingStep[] };

export interface ThinkingStep {
  id: string;
  title: string;
  subEvents: { type: 'status'; text: string }[];
}

export interface WebSearchImage {
  url: string;
  description?: string;
}

export interface WebSearchResult {
  title: string;
  url: string;
  content: string;
  publishedDate?: string;
  domain: string;
  favicon: string;
}

export interface ToolItem {
  id: string;
  tool: string;
  title: string;
  status: 'pending' | 'running' | 'completed' | 'error';
  input?: Record<string, unknown>;
  output?: Record<string, unknown>;
  // Web search image fields (populated for web_search_images tool)
  webSearchImages?: WebSearchImage[];
  webSearchResults?: WebSearchResult[];
  webSearchQuery?: string;
  // Screenshot data URL (populated for chrome_screenshot tool)
  screenshotDataUrl?: string;
}

export type ToolCall = ToolItem;

export interface SSEEvent {
  type: 'connected' | 'message' | 'usage' | 'status' | 'error' | 'heartbeat' | 'reasoning' | 'session_updated';
  data: Record<string, unknown>;
}

export interface SSEMessageData {
  id?: string;
  sessionId?: string;
  role?: 'user' | 'assistant';
  content?: string;
  messageType?: 'chat' | 'tool_use';
  requestId?: string;
  isStreaming?: boolean;
  isFinal?: boolean;
  metadata?: {
    tool?: string;
    status?: 'pending' | 'running' | 'completed' | 'error';
    input?: Record<string, unknown>;
    output?: Record<string, unknown>;
    title?: string;
  };
  createdAt?: string;
}

export interface SSEReasoningData {
  id?: string;
  sessionId?: string;
  requestId?: string;
  text?: string;
}

export interface SSEUsageData {
  sessionId?: string;
  inputTokens?: number;
  outputTokens?: number;
  totalCostUsd?: number;
  durationMs?: number;
  numTurns?: number;
}

export interface SSEStatusData {
  sessionId?: string;
  requestId?: string;
  status?: 'running' | 'completed' | 'cancelled' | 'error';
}
