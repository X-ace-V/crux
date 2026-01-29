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

const API_URL = 'http://localhost:5000/api';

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
      const response = await fetch(`${API_URL}/session/${sessionId}`);
      
      if (!response.ok) {
        console.error('Failed to load session:', response.status);
        setIsLoading(false);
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
            // Create new thinking step
            currentStep = {
              id: `step-${log.id}`,
              title: log.message,
              subEvents: []
            };
            thinkingSteps.push(currentStep);
          } else if (log.type === 'step_log' || log.type === 'log') {
            if (currentStep) {
              // Add to existing step
              currentStep.subEvents.push({
                type: 'status',
                text: log.message
              });
            } else {
              // No current step - create one from this log
              currentStep = {
                id: `step-${log.id}`,
                title: log.message,
                subEvents: []
              };
              thinkingSteps.push(currentStep);
            }
          } else if (log.type === 'search_result_log' && currentStep) {
            // Parse search query from log: "SEARCH_QUERY:xyz:SOURCE_COUNT:5"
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

        // Transform sources
        const sources: Source[] = (turn.sources || []).map((s: any) => ({
          title: s.title,
          url: s.url,
          description: s.description
        }));

        // If we have sources but no thinking steps, create a default step
        if (sources.length > 0 && thinkingSteps.length === 0) {
          thinkingSteps.push({
            id: `step-default-${turn.id}`,
            title: 'Searching the web...',
            subEvents: []
          });
        }

        // Count how many search queries we have (from search_result_log entries)
        const searchQueryLogs = (turn.logs || []).filter((l: any) => l.type === 'search_result_log');
        const numQueries = searchQueryLogs.length || 1;

        // Distribute sources across queries (roughly equal split)
        const sourcesPerQuery = Math.ceil(sources.length / numQueries);

        if (thinkingSteps.length > 0 && sources.length > 0) {
          // Find subEvents that are search queries (status type from search_result_log)
          const lastStep = thinkingSteps[thinkingSteps.length - 1];
          let sourceIndex = 0;
          
          // Try to attach sources after each query status
          const newSubEvents: typeof lastStep.subEvents = [];
          
          for (const subEvent of lastStep.subEvents) {
            newSubEvents.push(subEvent);
            
            // If this is a query status (not "Analyzing..." or "Synthesizing..."), attach sources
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
          
          // If we still have remaining sources, add them at the end
          if (sourceIndex < sources.length) {
            newSubEvents.push({
              type: 'sources',
              sources: sources.slice(sourceIndex)
            });
          }
          
          lastStep.subEvents = newSubEvents;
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

  const isChatMode = messages.length > 0 || isLoading;
  const isSplitScreen = isOpen && panelView === 'computer';
  const isOverlayOpen = isOpen && (panelView === 'thoughts' || panelView === 'citations');

  // Dynamic Width Class for Computer Panel
  const panelWidthClass = isSplitScreen ? (isCoworkMode ? 'w-[50%] opacity-100' : 'w-[60%] opacity-100') : 'w-0 opacity-0';
  
  const handleSendMessage = async (text: string, mode?: string, attachments: Attachment[] = []) => {
    const newUserMsg: Message = {
      role: 'user',
      content: text,
      attachments: attachments // <--- Add attachments here
    };

    setMessages(prev => [...prev, newUserMsg]);
    setIsLoading(true);

    const callbacks = {
      onUpdateMessages: setMessages,
      onSetLoading: setIsLoading,
      onSessionInit: (newSessionId: string) => {
        // Update ref with backend's authoritative session ID
        sessionIdRef.current = newSessionId;
        // Mark that we just created this session
        justCreatedSessionRef.current = true;
        // Update URL without adding to history stack
        navigate(`/c/${newSessionId}`, { replace: true });
        // Notify sidebar to refresh chat list (title gets generated async)
        setTimeout(() => {
          window.dispatchEvent(new CustomEvent('new-chat-created'));
        }, 2000); // Increased delay to allow title generation
      }
    };

    if (mode === 'agent') {
      // Agent Mode
      await handleAgentModeMessage(text, clientIdRef.current, callbacks);
    } else if (mode) {
      // Web Search Mode - pass empty string for new chats, let backend create session
      await handleWebSearchMessage(text, mode, sessionIdRef.current || '', callbacks);
    } else {
      // No mode selected - show error or handle regular chat
      console.warn('No mode selected');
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