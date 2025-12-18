import type { ChatResponse } from '../types/chat';

const BASE_URL = 'http://127.0.0.1:5000';

export const sendMessageToAgent = async (message: string): Promise<string> => {
  try {
    const response = await fetch(`${BASE_URL}/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ message }),
    });

    if (!response.ok) {
      throw new Error('Network response was not ok');
    }

    const data: ChatResponse = await response.json();
    return data.response;
  } catch (error) {
    console.error('Error calling chat API:', error);
    return "I'm sorry, I couldn't connect to the server.";
  }
};