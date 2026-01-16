import type { ThinkingStep } from '../types/chat';

const WS_URL = 'ws://localhost:8000/ws';

interface AgentEvent {
  type: 'thought' | 'tool_start' | 'tool_end' | 'answer' | 'artifact' | 'warning' | 'error';
  label: string;
  details: string;
  plan_id?: string;
  tool_name?: string;
}

export interface ArtifactFile {
  filename: string;
  planId: string;
}

interface AgentCallbacks {
  onToken: (text: string) => void;
  onStep: (step: ThinkingStep | null) => void;
  onArtifacts: (artifacts: ArtifactFile[]) => void;
  onComplete: () => void;
  onError: (error: string) => void;
  onFullHistory: (history: ThinkingStep[]) => void;
}

export const sendMessageToAgentMode = async (
  query: string,
  callbacks: AgentCallbacks,
  clientId: string = `client-${Date.now()}`
) => {
  let ws: WebSocket | null = null;
  let currentPlanId: string | null = null;
  const artifacts: ArtifactFile[] = [];
  const stepHistory: ThinkingStep[] = [];

  // Helper: Generate unique step ID
  const generateId = () => `step-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

  // Helper: Extract filename from artifact details
  const extractFilename = (details: string): string | null => {
    // Match patterns like "New artifact created: slides/file.html"
    const match = details.match(/(?:created:|generated:)\s*(.+\.(html|pdf|md|pptx|py|json|txt|js|ts|jsx|tsx|css|png|jpg|jpeg|svg))/i);
    return match ? match[1].trim() : null;
  };

  try {
    ws = new WebSocket(WS_URL);

    // Connection opened
    ws.onopen = () => {
      console.log('🔌 [AgentMode] WebSocket connected');
      // Send client identification
      ws?.send(JSON.stringify({ client_id: clientId }));
      
      // Send user query
      setTimeout(() => {
        ws?.send(query);
      }, 100);
    };

    // Handle incoming messages
    ws.onmessage = (event) => {
      try {
        const data: AgentEvent = JSON.parse(event.data);
        
        // Store plan_id for artifact downloads
        if (data.plan_id) {
          currentPlanId = data.plan_id;
        }

        switch (data.type) {
          case 'thought':
          case 'tool_start':
          case 'warning':
          case 'error': {
            // Create/update current thinking step (single active step)
            const step: ThinkingStep = {
              id: generateId(),
              title: data.label,
              subEvents: [{
                type: 'status',
                text: data.details
              }]
            };

            stepHistory.push(step);
            callbacks.onStep(step);
            callbacks.onFullHistory([...stepHistory]);
            break;
          }

          case 'tool_end': {
            // Show completion step
            const step: ThinkingStep = {
              id: generateId(),
              title: data.label,
              subEvents: [{
                type: 'status',
                text: data.details
              }]
            };

            stepHistory.push(step);
            callbacks.onStep(step);
            callbacks.onFullHistory([...stepHistory]);
            break;
          }

          case 'artifact': {
            // Extract filename and add to artifacts list
            const filename = extractFilename(data.details);
            if (filename && currentPlanId) {
              artifacts.push({
                filename,
                planId: currentPlanId
              });
              callbacks.onArtifacts([...artifacts]);
            }
            
            // Still show as thinking step
            const step: ThinkingStep = {
              id: generateId(),
              title: data.label,
              subEvents: [{
                type: 'status',
                text: data.details
              }]
            };
            
            stepHistory.push(step);
            callbacks.onStep(step);
            callbacks.onFullHistory([...stepHistory]);
            break;
          }

          case 'answer': {
            // Hide thinking step and show final answer
            callbacks.onToken(data.details);
            callbacks.onComplete();
            break;
          }

          default:
            console.warn('[AgentMode] Unknown event type:', data.type);
        }
      } catch (parseError) {
        console.error('[AgentMode] Error parsing message:', parseError);
      }
    };

    // Handle errors
    ws.onerror = (error) => {
      console.error('[AgentMode] WebSocket error:', error);
      callbacks.onError('Connection error occurred');
    };

    // Handle close
    ws.onclose = () => {
      console.log('🔌 [AgentMode] WebSocket closed');
    };

  } catch (error) {
    console.error('[AgentMode] Failed to connect:', error);
    callbacks.onError(error instanceof Error ? error.message : 'Unknown error occurred');
  }
};