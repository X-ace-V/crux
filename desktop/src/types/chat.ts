export interface Message {
  role: 'user' | 'agent';
  content: string;
  isStreaming?: boolean; 
}

export interface ChatResponse {
  response: string;
  status: string;
}