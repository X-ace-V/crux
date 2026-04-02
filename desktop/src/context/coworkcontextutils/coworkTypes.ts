// context/coworkTypes.ts

import type { ToolEvent, FileDiff, ChatImage, SelectedModel, ProviderStatus } from '../../types/cowork';
import type { Message, ThinkingStep, Attachment } from '../../types/chat';

// --- Context Types ---

export interface CoworkContextType {
  // Session State
  sessionId: string | null;
  sessionTitle: string | null;
  folderPath: string | null;
  folderName: string | null;
  isInitializing: boolean;
  isConnected: boolean;
  isFolderConnected: boolean;

  // Agent State
  isAgentWorking: boolean;
  isCancelling: boolean;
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
  sendMessage: (text: string, images?: ChatImage[], attachments?: Attachment[], mcpId?: string) => Promise<void>;
  cancelGeneration: () => Promise<void>;
  clearToolEvents: () => void;
  clearFileDiffs: () => void;

  // Model Selection
  selectedModel: SelectedModel | null;
  setSelectedModel: (model: SelectedModel | null) => void;
  availableProviders: ProviderStatus[] | null;
  refreshProviders: () => Promise<void>;

  // Image Generation Model Selection
  selectedImageModel: string | null;
  setSelectedImageModel: (imageModelId: string) => void;

  // Error
  error: string | null;
  clearError: () => void;
}
