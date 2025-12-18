export interface Message {
  role: 'user' | 'agent';
  content: string;
}

export interface ChatResponse {
  response: string;
  status: string;
}