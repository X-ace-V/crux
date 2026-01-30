import { streamChat, uploadFiles } from '../api/chatApi';
import type { Message, ThinkingStep, Attachment } from '../types/chat';

// Generate UUID for new sessions
const generatePlanId = (): string => {
  return `session_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
};

interface ChatHandlerCallbacks {
  onUpdateMessages: React.Dispatch<React.SetStateAction<Message[]>>;
  onSetLoading: (loading: boolean) => void;
  onSessionInit: (planId: string) => void;
}

interface SSEEvent {
  type: 'status' | 'tool_start' | 'result' | 'error' | 'plan_id';
  label?: string;
  details?: string;
  tool_name?: string;
  content?: string;
  plan_id?: string;
}

/**
 * Handle default chat mode with Staged Intelligence API
 */
export const handleChatMessage = async (
  message: string,
  planId: string | null,
  attachments: Attachment[],
  callbacks: ChatHandlerCallbacks
): Promise<void> => {
  const { onUpdateMessages, onSetLoading, onSessionInit } = callbacks;

  // Track thinking steps for this response
  const thinkingSteps: ThinkingStep[] = [];
  let currentStepId = 0;

  // Create initial agent message (streaming placeholder)
  const agentMessage: Message = {
    role: 'agent',
    content: '',
    isStreaming: true,
    thinkingSteps: [],
  };

  onUpdateMessages((prev) => [...prev, agentMessage]);

  try {
    // If we have files but no planId, generate one client-side
    let activePlanId = planId;
    if (attachments.length > 0 && !activePlanId) {
      activePlanId = generatePlanId();
      onSessionInit(activePlanId);
    }

    // 1. Upload files first if any
    if (attachments.length > 0 && activePlanId) {
      const files = attachments.map((att) => att.file);
      
      // Add upload status to thinking
      const uploadStep: ThinkingStep = {
        id: `step-upload-${currentStepId++}`,
        title: 'Uploading files...',
        subEvents: [
          {
            type: 'status',
            text: `Uploading ${files.length} file(s)`,
          },
        ],
      };
      thinkingSteps.push(uploadStep);
      
      onUpdateMessages((prev) => {
        const updated = [...prev];
        const lastIdx = updated.length - 1;
        updated[lastIdx] = {
          ...updated[lastIdx],
          thinkingSteps: [...thinkingSteps],
        };
        return updated;
      });

      await uploadFiles(activePlanId, files);
      
      // Update upload step as complete
      uploadStep.subEvents.push({
        type: 'status',
        text: `Successfully uploaded ${files.length} file(s)`,
      });
    }

    // 2. Stream chat response
    const response = await streamChat(activePlanId, message);
    const reader = response.body?.getReader();
    
    if (!reader) {
      throw new Error('No response body');
    }

    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      
      // Process complete SSE events
      const lines = buffer.split('\n');
      buffer = lines.pop() || ''; // Keep incomplete line in buffer

      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        
        const jsonStr = line.slice(5).trim();
        if (!jsonStr) continue;

        try {
          const event: SSEEvent = JSON.parse(jsonStr);
          processSSEEvent(event, thinkingSteps, currentStepId, onUpdateMessages, onSessionInit);
          
          if (event.type === 'status' || event.type === 'tool_start') {
            currentStepId++;
          }
        } catch (e) {
          console.warn('Failed to parse SSE event:', jsonStr, e);
        }
      }
    }

    // Mark streaming as complete
    onUpdateMessages((prev) => {
      const updated = [...prev];
      const lastIdx = updated.length - 1;
      updated[lastIdx] = {
        ...updated[lastIdx],
        isStreaming: false,
      };
      return updated;
    });

  } catch (error) {
    console.error('Chat handler error:', error);
    
    onUpdateMessages((prev) => {
      const updated = [...prev];
      const lastIdx = updated.length - 1;
      updated[lastIdx] = {
        ...updated[lastIdx],
        content: 'Sorry, an error occurred while processing your request.',
        isStreaming: false,
      };
      return updated;
    });
  } finally {
    onSetLoading(false);
  }
};

/**
 * Process individual SSE events
 */
const processSSEEvent = (
  event: SSEEvent,
  thinkingSteps: ThinkingStep[],
  stepId: number,
  onUpdateMessages: React.Dispatch<React.SetStateAction<Message[]>>,
  onSessionInit: (planId: string) => void
): void => {
  switch (event.type) {
    case 'plan_id':
      // Backend created a new session
      if (event.plan_id) {
        onSessionInit(event.plan_id);
      }
      break;

    case 'status': {
      const statusStep: ThinkingStep = {
        id: `step-${stepId}`,
        title: event.label || 'Processing',
        subEvents: [
          {
            type: 'status',
            text: event.details || '',
          },
        ],
      };
      thinkingSteps.push(statusStep);
      
      onUpdateMessages((prev) => {
        const updated = [...prev];
        const lastIdx = updated.length - 1;
        updated[lastIdx] = {
          ...updated[lastIdx],
          thinkingSteps: [...thinkingSteps],
        };
        return updated;
      });
      break;
    }

    case 'tool_start': {
      const toolStep: ThinkingStep = {
        id: `step-${stepId}`,
        title: event.label || event.tool_name || 'Using tool',
        subEvents: [
          {
            type: 'status',
            text: `Invoking ${event.tool_name || 'tool'}...`,
          },
        ],
      };
      thinkingSteps.push(toolStep);
      
      onUpdateMessages((prev) => {
        const updated = [...prev];
        const lastIdx = updated.length - 1;
        updated[lastIdx] = {
          ...updated[lastIdx],
          thinkingSteps: [...thinkingSteps],
        };
        return updated;
      });
      break;
    }

    case 'result':
      onUpdateMessages((prev) => {
        const updated = [...prev];
        const lastIdx = updated.length - 1;
        updated[lastIdx] = {
          ...updated[lastIdx],
          content: event.content || '',
          thinkingSteps: [...thinkingSteps],
        };
        return updated;
      });
      break;

    case 'error':
      console.error('SSE Error:', event.content || event.details);
      break;

    default:
      console.log('Unknown SSE event type:', event);
  }
};