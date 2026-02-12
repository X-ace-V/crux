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
  isCoworkMode?: boolean;
}

export type SearchMode = 'instant' | 'deep' | 'finance' | 'academic';

export interface Message {
  role: 'user' | 'agent';
  content: string;
  isStreaming?: boolean;
  thinkingSteps?: ThinkingStep[];
  isWebSearch?: boolean;
  mode?: SearchMode;   
  isAgentMode?: boolean;        
  planId?: string;              
  artifacts?: ArtifactFile[];
  fullThinkingHistory?: ThinkingStep[];    
  attachments?: Attachment[];
}

export interface ChatResponse {
  response: string;
  status: string;
}

export interface SearchLog {
  step: string;
  content: string;
  query?: string;
  sources?: Array<{ title: string; url: string }>;
}

export interface ArtifactFile {
  filename: string;
  planId: string;
}

export type FileType = 'code' | 'image' | 'pdf' | 'text' | 'unknown';

export interface FileSystemNode {
  id: string;
  name: string;
  type: 'file' | 'folder';
  fileType?: FileType;
  content?: string;
  children?: FileSystemNode[];
}

export interface Attachment {
  id: string;
  file: File;
  uploadedId?: string;   
  uploading?: boolean;
  error?: string;
}