/**
 * Chat-layer types — message structure, inline blocks, MCP app data,
 * file attachments, and supporting shapes used across chat components.
 */

export interface Source {
  title: string;
  url: string;
  description?: string;
}

export interface SubEvent {
  type: 'status' | 'sources' | 'log';
  text?: string;           
  query?: string;          
  sources?: Source[];      
}

export interface ThinkingStep {
  id: string;
  title: string;        
  subEvents: SubEvent[];  
  isWorkspaceMode?: boolean;
}

export interface CanvaCandidate {
  candidateId: string;
  url: string;
  thumbnailUrl: string;
}

export interface WebSearchResult {
  title: string;
  url: string;
  content: string;
  publishedDate?: string;
  domain: string;
  favicon: string;
}

export interface WebSearchImage {
  url: string;
  description?: string;
}

export interface McpAppData {
  id: string;
  appType?: 'excalidraw' | 'canva' | 'remotion' | 'generative_ui' | 'web_search' | 'image_gen';
  elements: string;   // JSON string of Excalidraw elements
  toolName: string;
  textContent?: string;
  // Image generation fields
  imageId?: string;
  imagePrompt?: string;
  imageMimeType?: string;
  imageAspectRatio?: string;
  imageResponseText?: string;
  imageError?: string;
  imageWarning?: string;
  imageSuccess?: boolean;
  toolStatus?: string;   // pass-through status for loading states (running → completed)
  // Canva-specific fields
  designId?: string;
  title?: string;
  editUrl?: string;
  viewUrl?: string;
  thumbnailUrl?: string;
  candidates?: CanvaCandidate[];
  // Shared image URL (image generation, web-search thumbnails, etc.)
  imageUrl?: string;
  // Generative UI fields
  html?: string;
  description?: string;
  markerId?: string;
  // Web search fields
  query?: string;
  topic?: string;
  results?: WebSearchResult[];
  images?: WebSearchImage[];
  // Remotion-specific fields
  sourceCode?: string;
  files?: Record<string, string>;
  filePath?: string;
  compositionId?: string;
  renderStatus?: string;
  videoUrl?: string;
  bundleUrl?: string;
  renderId?: string;
  durationInFrames?: number;
  fps?: number;
  width?: number;
  height?: number;
}

export interface ActiveToolCall {
  name: string;
  status: 'pending' | 'running' | 'completed' | 'error';
}

export type InlineBlock =
  | { type: 'reasoning'; steps: ThinkingStep[] }
  | { type: 'tools'; items: { name: string; status: string; id: string; detail?: string; input?: Record<string, any>; screenshotImageId?: string }[] }
  | { type: 'text'; content: string; key?: string; agentName?: string; agentDisplayName?: string; agentColor?: string }
  | { type: 'agent_switch'; agentName: string; displayName: string; color: string; description?: string }
  | { type: 'mcp_card'; app: McpAppData; toolEventId: string }
  | { type: 'compaction'; model: string; status: 'start' | 'done'; durationMs?: number }

export interface Message {
  role: 'user' | 'agent';
  content: string;
  messageId?: string;
  isStreaming?: boolean;
  thinkingSteps?: ThinkingStep[];
  isAgentMode?: boolean;
  planId?: string;
  artifacts?: ArtifactFile[];
  fullThinkingHistory?: ThinkingStep[];
  attachments?: Attachment[];
  mcpApps?: McpAppData[];
  activeToolCalls?: ActiveToolCall[];
  inlineBlocks?: InlineBlock[];
  // Standalone "Context compacted" separator message. Marks a boundary so the
  // streaming logic never reopens it or merges the following summary into it.
  isCompactionDivider?: boolean;
  // 'interrupted' means the OpenCode server crashed mid-response — the UI
  // renders a muted footer on the bubble so the user knows to retry.
  status?: 'complete' | 'interrupted';
}

export interface ArtifactFile {
  filename: string;
  planId: string;
}

export type FileType = 'code' | 'image' | 'pdf' | 'text' | 'office' | 'unknown';

export interface FileSystemNode {
  id: string;
  name: string;
  type: 'file' | 'folder';
  fileType?: FileType;
  content?: string;
  children?: FileSystemNode[];
  // Set when the file exceeds the preview/stream cap — the viewer shows a
  // "too large to preview" panel (with download) instead of attempting to load.
  tooLarge?: boolean;
  byteSize?: number;
}

export interface Attachment {
  id: string;
  file?: File;
  url?: string;
  name?: string;
  uploadedId?: string;
  uploading?: boolean;
  error?: string;
}

export interface FileEntry {
  path: string;
  size: number;
  isDirectory: boolean;
}