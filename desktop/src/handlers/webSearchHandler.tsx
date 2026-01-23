import { sendMessageToAgent } from '../api/websearchApi';
import type { Message, ThinkingStep } from '../types/chat';

interface WebSearchHandlerCallbacks {
  onUpdateMessages: (updater: (prev: Message[]) => Message[]) => void;
  onSetLoading: (loading: boolean) => void;
  onSessionInit?: (sessionId: string) => void;
}

export const handleWebSearchMessage = async (
  text: string,
  searchMode: string,
  sessionId: string,
  callbacks: WebSearchHandlerCallbacks
) => {
  const { onUpdateMessages, onSetLoading } = callbacks;

  // 1. Add User Message
  const userMsg: Message = { role: 'user', content: text };

  // 2. Add Empty Agent Message with Loading State
  const agentMsg: Message = {
    role: 'agent',
    content: '',
    isStreaming: true,
    thinkingSteps: [],
    isWebSearch: true,
    mode: searchMode as any
  };

  onUpdateMessages((prev) => [...prev, userMsg, agentMsg]);
  onSetLoading(true);

  // 3. Call Backend with mode
  await sendMessageToAgent(
    text,
    {
      // Handle Answer Token
      onToken: (token) => {
        onUpdateMessages((prev) => {
          const newHistory = [...prev];
          const lastIndex = newHistory.length - 1;
          if (newHistory[lastIndex].role === 'agent') {
            newHistory[lastIndex] = {
              ...newHistory[lastIndex],
              content: newHistory[lastIndex].content + token
            };
          }
          return newHistory;
        });
      },

      // Handle Thinking Steps
      onSteps: (steps: ThinkingStep[]) => {
        onUpdateMessages((prev) => {
          const newHistory = [...prev];
          const lastIndex = newHistory.length - 1;
          if (newHistory[lastIndex].role === 'agent') {
            newHistory[lastIndex] = {
              ...newHistory[lastIndex],
              thinkingSteps: steps
            };
          }
          return newHistory;
        });
      },

      // Handle Completion
      onComplete: () => {
        onSetLoading(false);
        onUpdateMessages((prev) => {
          const newHistory = [...prev];
          const lastIndex = newHistory.length - 1;
          if (newHistory[lastIndex].role === 'agent') {
            newHistory[lastIndex] = {
              ...newHistory[lastIndex],
              isStreaming: false
            };
          }
          return newHistory;
        });
      },

      // Handle Errors
      onError: (err) => {
        console.error(err);
        onSetLoading(false);
        onUpdateMessages((prev) => {
          const newHistory = [...prev];
          const lastIndex = newHistory.length - 1;
          if (newHistory[lastIndex].role === 'agent') {
            newHistory[lastIndex] = {
              ...newHistory[lastIndex],
              content: newHistory[lastIndex].content + `\n\n[Error: ${err}]`,
              isStreaming: false
            };
          }
          return newHistory;
        });
      },

      // Handle Session Initialization (URL update)
      onSessionInit: callbacks.onSessionInit
    },
    sessionId,
    searchMode
  );
};