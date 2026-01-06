export interface Message {
  role: 'user' | 'agent';
  content: string;
  isStreaming?: boolean; 
  logs?: SearchLog[]; 
  thinkingDuration?: number;
}

export interface ChatResponse {
  response: string;
  status: string;
}

export interface SearchLog {
  step: string; // "searching" | "sources"
  content: string; // The query string or "Sources found"
  sources?: Array<{ title: string; url: string }>; // Only present if step === 'sources'
}