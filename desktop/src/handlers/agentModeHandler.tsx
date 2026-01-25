import { sendMessageToAgentMode } from '../api/agentModeApi';
import type { Message, ThinkingStep, ArtifactFile } from '../types/chat';

interface AgentModeHandlerCallbacks {
  onUpdateMessages: (updater: (prev: Message[]) => Message[]) => void;
  onSetLoading: (loading: boolean) => void;
}

export const handleAgentModeMessage = async (
  text: string,
  clientId: string,
  callbacks: AgentModeHandlerCallbacks
) => {
  const { onUpdateMessages, onSetLoading } = callbacks;

  // Add User Message
  const userMsg: Message = { role: 'user', content: text };

  // Add Empty Agent Message with Loading State
  const agentMsg: Message = {
    role: 'agent',
    content: '',
    isStreaming: true,
    thinkingSteps: [],
    isAgentMode: true,
    artifacts: [],
    fullThinkingHistory: []
  };

  onUpdateMessages((prev) => [...prev, userMsg, agentMsg]);
  onSetLoading(true);

  // Call Agent Mode Backend
  await sendMessageToAgentMode(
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

      // Handle Single Active Thinking Step
      onStep: (step: ThinkingStep | null) => {
        onUpdateMessages((prev) => {
          const newHistory = [...prev];
          const lastIndex = newHistory.length - 1;
          if (newHistory[lastIndex].role === 'agent') {
            newHistory[lastIndex] = {
              ...newHistory[lastIndex],
              thinkingSteps: step ? [step] : []
            };
          }
          return newHistory;
        });
      },

      // Handle Full History
      onFullHistory: (history: ThinkingStep[]) => {
        onUpdateMessages((prev) => {
          const newHistory = [...prev];
          const lastIndex = newHistory.length - 1;
          if (newHistory[lastIndex].role === 'agent') {
            newHistory[lastIndex] = {
              ...newHistory[lastIndex],
              fullThinkingHistory: history
            };
          }
          return newHistory;
        });
      },

      // Handle Artifacts
      onArtifacts: (artifacts: ArtifactFile[]) => {
        onUpdateMessages((prev) => {
          const newHistory = [...prev];
          const lastIndex = newHistory.length - 1;
          if (newHistory[lastIndex].role === 'agent') {
            newHistory[lastIndex] = {
              ...newHistory[lastIndex],
              artifacts,
              planId: artifacts[0]?.planId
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
      }
    },
    clientId
  );
};