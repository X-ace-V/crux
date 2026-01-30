import { useState, useRef, useEffect } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import WelcomeInput from '../components/chat/WelcomeInput';
import ChatStream from '../components/chat/ChatStream';
import type { Message, ThinkingStep, SearchMode, Source, Attachment } from '../types/chat';
import CruxEnvironment from '../components/computer/CruxEnvironment';
import CoworkEnvironment from '../components/cowork/CoworkEnvironment';
import ThoughtSidebar from '../components/chat/ThoughtSidebar';
import { useEnvironment } from '../context/EnvironmentContext';
import CitationsSidebar from '../components/chat/citations/CitationsSidebar';
import { handleWebSearchMessage } from '../handlers/webSearchHandler';
import { handleAgentModeMessage } from '../handlers/agentModeHandler';
import { handleChatMessage } from '../handlers/chatHandler';

const WEBSEARCH_API_URL = 'http://localhost:5000/api';
const CHAT_API_URL = 'http://localhost:5000';

const ChatPage = () => {
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const { isOpen, panelView } = useEnvironment();

  // Detect Cowork Mode
  const location = useLocation();
  const isCoworkMode = location.pathname.includes('/cowork');


  // Routing
  const { sessionId: urlSessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();

  // Session ID: Use URL param if exists, otherwise null (new chat)
  const sessionIdRef = useRef<string | null>(urlSessionId || null);
  
  // Track if we just created this session (to avoid race condition)
  const justCreatedSessionRef = useRef<boolean>(false);

  // Client ID for agent mode
  const clientIdRef = useRef(`client-${Math.random().toString(36).substring(2, 9)}`);

  // Sync ref when URL changes
  useEffect(() => {
    sessionIdRef.current = urlSessionId || null;
  }, [urlSessionId]);

  // Load chat history when navigating to an existing session
  useEffect(() => {
    if (urlSessionId) {
      // Skip fetch if we just created this session (messages already in state)
      if (justCreatedSessionRef.current) {
        justCreatedSessionRef.current = false;
        return;
      }
      loadSessionHistory(urlSessionId);
    } else {
      // New chat - clear messages
      setMessages([]);
      justCreatedSessionRef.current = false;
    }
  }, [urlSessionId]);

  const loadSessionHistory = async (sessionId: string) => {
    try {
      setIsLoading(true);
      
      // Try web search endpoint first
      let response = await fetch(`${WEBSEARCH_API_URL}/session/${sessionId}`);
      let isWebSearch = true;
      
      // If not found, try staged intelligence endpoint
      if (!response.ok) {
        response = await fetch(`${CHAT_API_URL}/session/${sessionId}`);
        isWebSearch = false;
      }

      if (!response.ok) {
        console.error('Failed to load session:', response.status);
        setIsLoading(false);
        return;
      }

      const data = await response.json();
      
      if (isWebSearch) {
        // Parse web search session format
        loadWebSearchSession(data);
      } else {
        // Parse staged intelligence session format
        loadChatSession(data);
      }
    } catch (error) {
      console.error('Error loading session history:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const loadWebSearchSession = (data: any) => {
    const loadedMessages: Message[] = [];

    for (const turn of data.turns) {
      loadedMessages.push({
        role: 'user',
        content: turn.user_query
      });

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
        } else if (log.type === 'step_log' || log.type === 'log') {
          if (currentStep) {
            currentStep.subEvents.push({
              type: 'status',
              text: log.message
            });
          } else {
            currentStep = {
              id: `step-${log.id}`,
              title: log.message,
              subEvents: []
            };
            thinkingSteps.push(currentStep);
          }
        } else if (log.type === 'search_result_log' && currentStep) {
          const match = log.message.match(/SEARCH_QUERY:(.+):SOURCE_COUNT:(\d+)/);
          if (match) {
            const query = match[1];
            currentStep.subEvents.push({
              type: 'status',
              text: query
            });
          }
        }
      }

      const sources: Source[] = (turn.sources || []).map((s: any) => ({
        title: s.title,
        url: s.url,
        description: s.description
      }));

      if (sources.length > 0 && thinkingSteps.length === 0) {
        thinkingSteps.push({
          id: `step-default-${turn.id}`,
          title: 'Searching the web...',
          subEvents: []
        });
      }

      const searchQueryLogs = (turn.logs || []).filter((l: any) => l.type === 'search_result_log');
      const numQueries = searchQueryLogs.length || 1;
      const sourcesPerQuery = Math.ceil(sources.length / numQueries);

      if (thinkingSteps.length > 0 && sources.length > 0) {
        const lastStep = thinkingSteps[thinkingSteps.length - 1];
        let sourceIndex = 0;
        const newSubEvents: typeof lastStep.subEvents = [];
        
        for (const subEvent of lastStep.subEvents) {
          newSubEvents.push(subEvent);
          
          if (subEvent.type === 'status' && 
              subEvent.text && 
              !subEvent.text.includes('Analyzing') && 
              !subEvent.text.includes('Synthesizing')) {
            const querySourcesSlice = sources.slice(sourceIndex, sourceIndex + sourcesPerQuery);
            if (querySourcesSlice.length > 0) {
              newSubEvents.push({
                type: 'sources',
                sources: querySourcesSlice
              });
              sourceIndex += sourcesPerQuery;
            }
          }
        }
        
        if (sourceIndex < sources.length) {
          newSubEvents.push({
            type: 'sources',
            sources: sources.slice(sourceIndex)
          });
        }
        
        lastStep.subEvents = newSubEvents;
      }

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
  };

  const loadChatSession = (data: any) => {
    const loadedMessages: Message[] = [];

    // Adapt to staged intelligence session format
    // Adjust based on actual response structure from your backend
    for (const turn of data.messages || data.turns || []) {
      if (turn.role === 'user' || turn.type === 'user') {
        loadedMessages.push({
          role: 'user',
          content: turn.content || turn.message
        });
      } else {
        loadedMessages.push({
          role: 'agent',
          content: turn.content || turn.response,
          isStreaming: false
        });
      }
    }

    setMessages(loadedMessages);
  };

  const isChatMode = messages.length > 0 || isLoading;
  const isSplitScreen = isOpen && panelView === 'computer';
  const isOverlayOpen = isOpen && (panelView === 'thoughts' || panelView === 'citations');

  // Dynamic Width Class for Computer Panel
  const panelWidthClass = isSplitScreen ? (isCoworkMode ? 'w-[50%] opacity-100' : 'w-[60%] opacity-100') : 'w-0 opacity-0';
  
  const handleSendMessage = async (text: string, mode?: string, attachments: Attachment[] = []) => {
    const newUserMsg: Message = {
      role: 'user',
      content: text,
      attachments: attachments
    };

    setMessages(prev => [...prev, newUserMsg]);
    setIsLoading(true);

    const callbacks = {
      onUpdateMessages: setMessages,
      onSetLoading: setIsLoading,
      onSessionInit: (newSessionId: string) => {
        sessionIdRef.current = newSessionId;
        justCreatedSessionRef.current = true;
        navigate(`/c/${newSessionId}`, { replace: true });
        setTimeout(() => {
          window.dispatchEvent(new CustomEvent('new-chat-created'));
        }, 2000);
      }
    };

    if (mode === 'agent') {
      // Agent Mode
      await handleAgentModeMessage(text, clientIdRef.current, callbacks);
    } else if (mode === 'instant' || mode === 'deep' || mode === 'finance' || mode === 'academic') {
      // Web Search Mode
      await handleWebSearchMessage(text, mode, sessionIdRef.current || '', callbacks);
    } else {
      // DEFAULT: Chat Mode
      await handleChatMessage(text, sessionIdRef.current, attachments, callbacks);
    }
  };

  return (
    <div className="w-full h-full flex overflow-hidden bg-light-bg dark:bg-dark-bg relative">

      {/* 1. CHAT AREA */}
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

      {/* 2. COMPUTER PANEL */}
      <div className={`
        h-full transition-all duration-300 ease-in-out overflow-hidden shrink-0
        ${panelWidthClass}
      `}>
        {/* Conditional Rendering based on Mode */}
        
        {isCoworkMode ? (
           <CoworkEnvironment />
        ) : (
           <CruxEnvironment />
        )}
      </div>

      {/* 3. SIDEBAR PANEL (Thoughts/Citations) */}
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