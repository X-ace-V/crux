import type { ChatResponse } from '../types/chat';

const BASE_URL = 'http://127.0.0.1:5000';
const ENDPOINT = '/chat'; 

interface StreamOptions {
  onToken: (token: string) => void;
  onComplete?: () => void;
  onError?: (error: Error) => void;
}

export const sendMessageToAgent = async (
  message: string, 
  { onToken, onComplete, onError }: StreamOptions
): Promise<void> => {
  try {
    const response = await fetch(`${BASE_URL}${ENDPOINT}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ message }),
    });

    if (!response.ok) {
      throw new Error('Network response was not ok');
    }

    const contentType = response.headers.get('content-type');

    // --- SCENARIO 1: FULL DUMP (Simulated Streaming) ---
    if (contentType && contentType.includes('application/json')) {
      const data: ChatResponse = await response.json();
      const fullText = data.response;
      
      const chunkSize = 30;
      let currentIndex = 0;

      const interval = setInterval(() => {
        if (currentIndex >= fullText.length) {
          clearInterval(interval);
          onComplete?.();
          return;
        }
        const chunk = fullText.slice(currentIndex, currentIndex + chunkSize);
        onToken(chunk);
        currentIndex += chunkSize;
      }, 10);

    } else {
      // --- SCENARIO 2: REAL STREAMING (SSE Parsing) ---
      if (!response.body) throw new Error('ReadableStream not supported.');

      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const rawChunk = decoder.decode(value, { stream: true });
        
        // Split by newlines as multiple data packets might arrive at once
        const lines = rawChunk.split('\n');

        for (const line of lines) {
          const trimmedLine = line.trim();
          
          if (!trimmedLine || !trimmedLine.startsWith('data: ')) continue;

          try {
            // Remove "data: " prefix and parse the JSON
            const jsonStr = trimmedLine.replace('data: ', '');
            
            // Check for explicit DONE signal if your backend sends it
            if (jsonStr === '[DONE]') continue;

            const data = JSON.parse(jsonStr);
            
            // Only send the actual text content
            if (data.chunk) {
              onToken(data.chunk);
            }
          } catch (e) {
            console.error('Error parsing SSE JSON:', e);
          }
        }
      }
      
      onComplete?.();
    }

  } catch (error) {
    console.error('Error calling chat API:', error);
    if (onError && error instanceof Error) {
      onError(error);
    }
  }
};