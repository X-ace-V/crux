import type { ThinkingStep } from '../types/chat';

const BASE_URL = 'http://localhost:8000';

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
  clientId: string
) => {
  let eventSource: EventSource | null = null;
  const artifacts: ArtifactFile[] = [];
  const stepHistory: ThinkingStep[] = [];
  
  // Generate unique step ID
  const generateId = () => `step-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

  // Extract filename from artifact details
  const extractFilename = (details: string): string | null => {
    const match = details.match(/\b([a-zA-Z0-9_\-\/]+\.(?:html|pdf|md|pptx|py|json|txt|js|ts|jsx|tsx|css|png|jpg|jpeg|svg|csv|sql|yaml|yml))\b/i);
    return match ? match[1] : null;
  };

  try {
    // Setup the SSE Connection
    const streamUrl = `${BASE_URL}/api/stream/${clientId}`;
    eventSource = new EventSource(streamUrl);

    eventSource.onopen = () => {
      console.log('📡 [AgentMode] SSE Connected');
    };

    eventSource.onmessage = (event) => {
      // Heartbeat check
      if (event.data === ': heartbeat') return;

      try {
        const data: AgentEvent = JSON.parse(event.data);

        switch (data.type) {
          case 'thought':
          case 'tool_start':
          case 'warning':
          case 'error': {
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
            // Extract filename using the robust regex
            const filename = extractFilename(data.details);
            
            // Only process if we have a filename AND the backend provided a plan_id
            if (filename && data.plan_id) {
              // Deduplicate: Don't add if we already have it
              const exists = artifacts.some(a => a.filename === filename && a.planId === data.plan_id);
              
              if (!exists) {
                console.log(`📂 [AgentMode] Artifact detected: ${filename}`);
                artifacts.push({
                  filename,
                  planId: data.plan_id
                });
                // Update UI immediately
                callbacks.onArtifacts([...artifacts]);
              }
            }
            
            // Render as a thinking step in the chat stream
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
            // Append the text chunk
            callbacks.onToken(data.details);
            
            // If the backend sends a specific "COMPLETE" signal in the label, we could close here,
            callbacks.onComplete(); 
            break;
          }

          default:
            console.warn('[AgentMode] Unknown event type:', data.type);
        }
      } catch (parseError) {
        console.error('[AgentMode] Error parsing SSE message:', parseError);
      }
    };

    eventSource.onerror = (err) => {
      console.error('[AgentMode] SSE Error:', err);
    };

    // Send the Prompt
    const response = await fetch(`${BASE_URL}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_id: clientId,
        prompt: query
      })
    });

    if (!response.ok) {
      const errText = await response.text();
      let errMsg = 'Failed to send message';
      
      if (response.status === 429) {
        errMsg = 'Agent is currently busy with another task.';
      } else {
        try {
          const jsonErr = JSON.parse(errText);
          errMsg = jsonErr.error || jsonErr.message || errMsg;
        } catch { /* empty */ }
      }
      
      throw new Error(errMsg);
    }

  } catch (error) {
    console.error('[AgentMode] Failed to initiate:', error);
    callbacks.onError(error instanceof Error ? error.message : 'Unknown error occurred');
    if (eventSource) {
      eventSource.close();
    }
  }

  // Return a cleanup function if needed by the UI
  return () => {
    if (eventSource) {
      console.log('🔌 [AgentMode] Closing SSE connection manually');
      eventSource.close();
    }
  };
};