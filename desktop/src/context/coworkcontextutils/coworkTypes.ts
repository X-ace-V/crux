// context/coworkTypes.ts

import type { ToolEvent, FileDiff, ChatImage } from '../../types/cowork';
import type { Message, ThinkingStep, Attachment } from '../../types/chat';

// --- Context Types ---

export interface CoworkContextType {
  // Session State
  sessionId: string | null;
  opencodeSessionId: string | null;
  sessionTitle: string | null;
  folderPath: string | null;
  folderName: string | null;
  isInitializing: boolean;
  isConnected: boolean;
  isFolderConnected: boolean;

  // Agent State
  isAgentWorking: boolean;
  streamingText: string;
  currentMessageId: string | null;

  // Tool Events & Diffs
  toolEvents: ToolEvent[];
  fileDiffs: FileDiff[];
  thinkingSteps: ThinkingStep[];

  // Messages
  messages: Message[];
  isLoading: boolean;
  isResuming: boolean;

  // Cowork Mode
  coworkMode: 'build' | 'plan';
  setCoworkMode: (mode: 'build' | 'plan') => void;

  // Actions
  connectFolder: (path: string, name: string) => Promise<void>;
  disconnectFolder: () => void;
  sendMessage: (text: string, images?: ChatImage[], attachments?: Attachment[], activeMcp?: string) => Promise<void>;
  clearToolEvents: () => void;
  clearFileDiffs: () => void;

  // Error
  error: string | null;
  clearError: () => void;
}
