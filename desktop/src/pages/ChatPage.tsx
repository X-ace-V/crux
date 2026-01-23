import { useState, useRef, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import WelcomeInput from '../components/chat/WelcomeInput';
import ChatStream from '../components/chat/ChatStream';
import type { Message, ThinkingStep, SearchMode } from '../types/chat';
import CruxEnvironment from '../components/computer/CruxEnvironment';
import ThoughtSidebar from '../components/chat/ThoughtSidebar';
import { useEnvironment } from '../context/EnvironmentContext';
import CitationsSidebar from '../components/chat/citations/CitationsSidebar';
import { handleWebSearchMessage } from '../handlers/webSearchHandler';
import { handleAgentModeMessage } from '../handlers/agentModeHandler';

const ChatPage = () => {
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const { isOpen, panelView } = useEnvironment();

  // Routing
  const { sessionId: urlSessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();

  // Session ID: Use URL param if exists, otherwise null (new chat)
  const sessionIdRef = useRef<string | null>(urlSessionId || null);

  // Sync ref when URL changes (e.g., navigating between chats)
  useEffect(() => {
    sessionIdRef.current = urlSessionId || null;
  }, [urlSessionId]);

  // Load chat history when navigating to an existing session
  useEffect(() => {
    if (urlSessionId) {
      loadSessionHistory(urlSessionId);
    } else {
      // New chat - clear messages
      setMessages([]);
    }
  }, [urlSessionId]);

  const loadSessionHistory = async (sessionId: string) => {
    try {
      setIsLoading(true);
      const response = await fetch(`http://localhost:5000/api/session/${sessionId}`);
      
      if (!response.ok) {
        console.error('Failed to load session');
        return;
      }

      const data = await response.json();
      const loadedMessages: Message[] = [];

      for (const turn of data.turns) {
        // Add user message
        loadedMessages.push({
          role: 'user',
          content: turn.user_query
        });

        // Transform logs into ThinkingSteps
        const thinkingSteps: ThinkingStep[] = [];
        let currentStep: ThinkingStep | null = null;

        for (const log of turn.logs || []) {
          if (log.type === 'task_start') {
            currentStep = {
              id: `step-${log.id}`,
              title: log.message,
              subEvents: []
            };
            thinkingSteps.push(currentStep);
          } else if (currentStep && ['step_log', 'log'].includes(log.type)) {
            currentStep.subEvents.push({
              type: 'status',
              text: log.message
            });
          }
        }

        // Transform sources
        const sources = (turn.sources || []).map((s: any) => ({
          title: s.title,
          url: s.url,
          description: s.description
        }));

        // Add sources to last thinking step if exists
        if (thinkingSteps.length > 0 && sources.length > 0) {
          thinkingSteps[thinkingSteps.length - 1].subEvents.push({
            type: 'sources',
            sources: sources
          });
        }

        // Add agent message
        loadedMessages.push({
          role: 'agent',
          content: turn.ai_response,
          isStreaming: false,
          isWebSearch: true,
          mode: turn.mode as SearchMode,
          thinkingSteps: thinkingSteps
        });
      }

      setMessages(loadedMessages);
    } catch (error) {
      console.error('Error loading session history:', error);
    } finally {
      setIsLoading(false);
    }
  };


  // client ID for agent mode:
  const clientIdRef = useRef(`client-${Math.random().toString(36).substring(2, 9)}`);


  const isChatMode = messages.length > 0 || isLoading;
  const isSplitScreen = isOpen && panelView === 'computer';
  const isOverlayOpen = isOpen && (panelView === 'thoughts' || panelView === 'citations');
  
  const handleSendMessage = async (text: string, mode?: string) => {
  const callbacks = {
    onUpdateMessages: setMessages,
    onSetLoading: setIsLoading,
    onSessionInit: (newSessionId: string) => {
      // Update ref with backend's authoritative session ID
      sessionIdRef.current = newSessionId;
      // Update URL without adding to history stack
      navigate(`/c/${newSessionId}`, { replace: true });
      // Notify sidebar to refresh chat list (title gets generated async)
      setTimeout(() => {
        window.dispatchEvent(new CustomEvent('new-chat-created'));
      }, 1500); // Delay to allow title generation on backend
    }
  };

  if (mode === 'agent') {
    // Agent Mode
    await handleAgentModeMessage(text, clientIdRef.current, callbacks);
  } else if (mode) {
    // Web Search Mode - pass null for new chats, let backend create session
    await handleWebSearchMessage(text, mode, sessionIdRef.current || '', callbacks);
  } else {
    // No mode selected - show error or handle regular chat
    console.warn('No mode selected');
  }
};

  return (
    <div className="w-full h-full flex overflow-hidden bg-light-bg dark:bg-dark-bg relative">

      {/* 1. CHAT AREA: flex-1 allows it to shrink/grow based on siblings */}
      <div className={`
        relative h-full transition-all duration-300 ease-in-out flex flex-col
        flex-1 min-w-0
        ${isSplitScreen ? 'border-r border-light-sidebar-stroke/20 dark:border-dark-sidebar-stroke/20' : ''}
      `}>
        {isChatMode && (
          <div
            className="absolute inset-0 overflow-y-auto custom-scrollbar pb-35"
            style={{
              maskImage: 'linear-gradient(to bottom, black calc(100% - 150px), transparent calc(100% - 60px))',
              WebkitMaskImage: 'linear-gradient(to bottom, black calc(100% - 150px), transparent calc(100% - 60px))'
            }}
          >
            <ChatStream messages={messages} isLoading={isLoading} />
          </div>
        )}

        <div className={`
          absolute left-0 w-full flex justify-center transition-all duration-500 ease-in-out
          ${isChatMode ? 'bottom-0 pb-4' : 'top-1/2 -translate-y-1/2 -mt-10'}
        `}>
          <WelcomeInput
            onSendMessage={handleSendMessage}
            isChatMode={isChatMode}
          />
        </div>
      </div>

      {/* 2. COMPUTER PANEL: Pushes layout when open */}
      <div className={`
        h-full transition-all duration-300 ease-in-out overflow-hidden shrink-0
        ${isSplitScreen ? 'w-[60%] opacity-100' : 'w-0 opacity-0'}
      `}>
        <CruxEnvironment />
      </div>

      {/* 3. SIDEBAR PANEL (Thoughts/Citations): Now pushes layout instead of overlaying */}
      <div className={`
        h-full 
        bg-light-bg dark:bg-dark-bg
        border-l border-light-sidebar-stroke/20 dark:border-dark-sidebar-stroke/20
        transition-all duration-300 ease-in-out overflow-hidden
        ${isOverlayOpen ? 'w-[30%] min-w-[320px] opacity-100' : 'w-0 opacity-0'}
      `}>
        <div className="w-full h-full min-w-[320px]">
          {panelView === 'thoughts' && <ThoughtSidebar />}
          {panelView === 'citations' && <CitationsSidebar />}
        </div>
      </div>

    </div>
  );
};

export default ChatPage;