import type { ThinkingStep, SubEvent, Source } from '../types/chat';

const API_URL = 'http://localhost:5000/api/search';

interface StreamCallbacks {
  onToken: (text: string) => void;
  onSteps: (steps: ThinkingStep[]) => void;
  onComplete: () => void;
  onError: (error: string) => void;
  onSessionInit?: (sessionId: string) => void;
}

export const sendMessageToAgent = async (
  query: string,
  callbacks: StreamCallbacks,
  sessionId: string = 'default-session-id',
  mode: string = 'instant'
) => {
  // If no mode provided (non-web-search), don't call API
  if (!mode) {
    callbacks.onError('No search mode selected. Please enable web search.');
    callbacks.onComplete();
    return;
  }

  // Internal state to build steps
  const steps: ThinkingStep[] = [];
  let currentStepId: string | null = null;

  // Get current step
  const getCurrentStep = (): ThinkingStep | null => {
    if (!currentStepId) return null;
    return steps.find(s => s.id === currentStepId) || null;
  };

  // Generate unique ID
  const generateId = () => `step-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

  // Emit steps update
  const emitSteps = () => {
    callbacks.onSteps([...steps]);
  };

  try {
    const response = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query: query,
        mode: mode,
        session_id: sessionId
      }),
    });

    if (!response.ok) {
      throw new Error(`Server Error: ${response.statusText}`);
    }

    if (!response.body) {
      throw new Error('Response body is empty');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (!line.trim()) continue;

        try {
          const event = JSON.parse(line);

          switch (event.type) {
            case 'task_start': {
              const newStep: ThinkingStep = {
                id: generateId(),
                title: event.data,
                subEvents: []
              };
              steps.push(newStep);
              currentStepId = newStep.id;
              emitSteps();
              break;
            }

            case 'step_log': {
              const currentStep = getCurrentStep();
              if (currentStep) {
                const subEvent: SubEvent = {
                  type: 'status',
                  text: event.data
                };
                currentStep.subEvents.push(subEvent);
                emitSteps();
              }
              break;
            }

            case 'search_result': {
              const currentStep = getCurrentStep();
              if (currentStep && event.data) {
                const sources: Source[] = event.data.sources || [];
                const subEvent: SubEvent = {
                  type: 'sources',
                  query: event.data.query,
                  sources: sources
                };
                currentStep.subEvents.push(subEvent);
                emitSteps();
              }
              break;
            }

            case 'log': {
              // If no current step, create a standalone one
              if (!currentStepId) {
                const logStep: ThinkingStep = {
                  id: generateId(),
                  title: event.data,
                  subEvents: []
                };
                steps.push(logStep);
                currentStepId = logStep.id;
              } else {
                // Add as sub-event to current step
                const currentStep = getCurrentStep();
                if (currentStep) {
                  const subEvent: SubEvent = {
                    type: 'log',
                    text: event.data
                  };
                  currentStep.subEvents.push(subEvent);
                }
              }
              emitSteps();
              break;
            }

            case 'answer_chunk': {
              if (typeof event.data === 'string') {
                callbacks.onToken(event.data);
              }
              break;
            }

            case 'content': {
              if (typeof event.data === 'string') {
                callbacks.onToken(event.data);
              }
              break;
            }

            case 'error': {
              callbacks.onError(event.data);
              break;
            }

            case 'session_init': {
              if (event.data?.session_id && callbacks.onSessionInit) {
                callbacks.onSessionInit(event.data.session_id);
              }
              break;
            }

            default:
              console.warn('Unknown event type:', event.type);
          }
        } catch (parseError) {
          console.error('Error parsing JSON chunk:', parseError, line);
        }
      }
    }

    callbacks.onComplete();

  } catch (error) {
    console.error('API Request Failed:', error);
    callbacks.onError(error instanceof Error ? error.message : 'Unknown error occurred');
  }
};