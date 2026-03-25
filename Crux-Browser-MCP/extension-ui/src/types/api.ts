export interface Engine {
  id: string;
  name: string;
  providerId: string;
  models: Model[];
}

export interface Model {
  id: string;
  name: string;
}

export interface SessionInfo {
  id: string;
  projectId: string;
  name: string;
  engineName: string;
  model?: string;
  provider?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface ActBody {
  instruction: string;
  requestId?: string;
  cliPreference?: string;
  model?: string;
  projectId?: string;
  images?: { id: string; name?: string }[];
}

export interface AgentMessage {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant' | 'tool' | 'system';
  content: string;
  messageType?: 'chat' | 'tool_use';
  requestId?: string;
  metadata?: Record<string, unknown>;
  isStreaming?: boolean;
  isFinal?: boolean;
  createdAt: string;
}
