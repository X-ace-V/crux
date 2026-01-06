import type { SearchLog } from '../types/chat';

const API_URL = 'http://localhost:5000/api/search'; // Adjust port if needed

interface StreamCallbacks {
  onToken: (text: string) => void;
  onLogs: (logs: SearchLog[]) => void;
  onComplete: () => void;
  onError: (error: string) => void;
}

export const sendMessageToAgent = async (
  query: string,
  callbacks: StreamCallbacks,
  sessionId: string = 'default-session-id'
) => {
  try {
    const response = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query: query,
        mode: 'instant', // Explicitly requesting Instant Mode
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

      // Decode the chunk and append to buffer
      buffer += decoder.decode(value, { stream: true });

      // Split by newline (NDJSON format)
      // We might get multiple JSON objects in one chunk, or half of one.
      const lines = buffer.split('\n');

      // The last element is potentially incomplete, keep it in the buffer
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (!line.trim()) continue; // Skip empty lines

        try {
          const event = JSON.parse(line);

          switch (event.type) {
            case 'log':
              // Backend sends: { type: "logs", data: [...] }
              if (event.data) {
                callbacks.onLogs([event.data]); // Wrap in array to match signature, or update callback signature
              }
              break;

            case 'content':
              // Backend sends: { type: "content", data: "token" }
              if (typeof event.data === 'string') {
                callbacks.onToken(event.data);
              }
              break;

            case 'error':
              callbacks.onError(event.data);
              break;
              
            default:
              console.warn('Unknown event type:', event.type);
          }
        } catch (parseError) {
          console.error('Error parsing JSON chunk:', parseError, line);
        }
      }
    }

    // Finished stream
    callbacks.onComplete();

  } catch (error) {
    console.error('API Request Failed:', error);
    callbacks.onError(error instanceof Error ? error.message : 'Unknown error occurred');
  }
};