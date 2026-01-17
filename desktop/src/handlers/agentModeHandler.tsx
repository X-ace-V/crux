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

  // 1. Add User Message
  const userMsg: Message = { role: 'user', content: text };

  // 2. Add Empty Agent Message with Loading State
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

  // 3. Call Agent Mode Backend
  await sendMessageToAgentMode(
    text,
    {
      // Handle Answer Token (final summary)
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
              thinkingSteps: step ? [step] : [] // Single step or empty
            };
          }
          return newHistory;
        });
      },

      // Handle Full History (for thought sidebar)
      onFullHistory: (history: ThinkingStep[]) => {
        onUpdateMessages((prev) => {
          const newHistory = [...prev];
          const lastIndex = newHistory.length - 1;
          if (newHistory[lastIndex].role === 'agent') {
            newHistory[lastIndex] = {
              ...newHistory[lastIndex],
              fullThinkingHistory: history  // NEW: Store full history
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
              planId: artifacts[0]?.planId // Store plan_id for downloads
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