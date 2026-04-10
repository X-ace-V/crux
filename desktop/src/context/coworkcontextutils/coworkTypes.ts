/** Shape of the value provided by CoworkContext — consumed via useCowork(). */

import type { ToolEvent, FileDiff, ChatImage, SelectedModel, ProviderStatus } from '../../types/cowork';
import type { Message, ThinkingStep, Attachment } from '../../types/chat';

export interface CoworkContextType {
  sessionId: string | null;
  sessionTitle: string | null;
  folderPath: string | null;
  folderName: string | null;
  isInitializing: boolean;
  isConnected: boolean;
  isFolderConnected: boolean;

  isAgentWorking: boolean;
  isCancelling: boolean;
  streamingText: string;
  currentMessageId: string | null;

  toolEvents: ToolEvent[];
  fileDiffs: FileDiff[];
  thinkingSteps: ThinkingStep[];

  messages: Message[];
  isLoading: boolean;
  isResuming: boolean;

  coworkMode: 'build' | 'plan';
  setCoworkMode: (mode: 'build' | 'plan') => void;

  selectedMcp: string | null;
  setSelectedMcp: (mcpId: string | null) => void;

  connectFolder: (path: string, name: string) => Promise<void>;
  disconnectFolder: () => void;
  sendMessage: (text: string, images?: ChatImage[], attachments?: Attachment[], mcpId?: string, variant?: string) => Promise<void>;
  cancelGeneration: () => Promise<void>;
  clearToolEvents: () => void;
  clearFileDiffs: () => void;

  selectedModel: SelectedModel | null;
  setSelectedModel: (model: SelectedModel | null) => void;
  availableProviders: ProviderStatus[] | null;
  refreshProviders: () => Promise<void>;

  selectedImageModel: string | null;
  setSelectedImageModel: (imageModelId: string) => void;

  error: string | null;
  clearError: () => void;
}
