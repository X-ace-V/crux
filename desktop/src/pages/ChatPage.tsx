import { useState, useRef, useEffect } from 'react';
import WelcomeInput from '../components/chat/WelcomeInput';
import ChatStream from '../components/chat/ChatStream';
import { sendMessageToAgent } from '../api/websearchApi';
import type { Message, ThinkingStep, SearchMode } from '../types/chat';
import CruxEnvironment from '../components/computer/CruxEnvironment';
import ThoughtSidebar from '../components/chat/ThoughtSidebar';
import { useEnvironment } from '../context/EnvironmentContext';

// Simple UUID generator for session
const generateSessionId = () => `session-${Math.random().toString(36).substring(2, 9)}`;

const ChatPage = () => {
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const { isOpen, panelView } = useEnvironment();

  useEffect(() => {
  const testContent = `Lionel Messi is a highly decorated Argentinian professional soccer player widely considered to be one of the greatest of all time [2]. He currently plays as a forward for Inter Miami CF [3]. Messi holds numerous records, including most goals in a calendar year (91), most goals for a single club (672 for Barcelona), and most goals in La Liga (474) [1, 2].

  Throughout his illustrious career, Messi has achieved remarkable success both individually and with his teams. He has won the Champions League four times, the Spanish Cup seven times, and the Spanish Super Cup seven times [5]. In 2022, he captained Argentina to victory in the FIFA World Cup [5]. He has also been recognized with numerous individual awards, including nine La Liga Best Player awards and three Best FIFA Men's Player awards [2].

  Prior to joining Inter Miami CF, Messi was an icon for FC Barcelona [9]. His contributions led Barcelona to win multiple titles, solidifying his place in the club's history [2, 5]. He also played for Paris Saint-Germain [3]. His career stats showcase his consistent performance at the highest levels of competition, including the UEFA Champions League, La Liga, and other major tournaments [4].

  Off the field, Messi is a global icon with substantial earnings through endorsements [10]. His estimated net worth in 2026 is $850 million [6]. He earns an estimated $70 million annually through endorsements with long-standing partnerships with international brands [10]. Previously, Messi earned $20 million in salary and bonuses, along with $19 million in endorsements [7]. He remains one of the highest-paid athletes in the world [8].
  [1](https://en.wikipedia.org/wiki/Lionel_Messi)
  [2](https://www.espn.com/soccer/story/_/id/40624256/lionel-messi-soccer-career-stats-accolades-honors)
  [3](https://fbref.com/en/players/d70ce98e/Lionel-Messi)
  [4](https://www.transfermarkt.us/lionel-messi/leistungsdaten/spieler/28003)
  [5](https://www.transfermarkt.us/lionel-messi/erfolge/spieler/28003)
  [6](https://parade.com/celebrities/lionel-messi-net-worth)
  [7](https://paywizard.org/salary/vip-check/lionel-messi)
  [8](https://www.celebritynetworth.com/richest-athletes/richest-soccer/lionel-messi-net-worth/)
  [9](https://www.forbes.com/profile/lionel-messi/)
  [10](https://luxe.outlookindia.com/art-design/celebrities/lionel-messi-lands-in-kolkata-goat-india-tour-2025-rodrigo-de-paul-luis-suarez-in-pics)`;

    const testMessages: Message[] = [
      {
        role: 'user',
        content: 'Tell me about Lionel Messi'
      },
      {
        role: 'agent',
        content: testContent,
        isStreaming: false,
        isWebSearch: true,
        mode: 'instant',
        thinkingSteps: []
      }
    ];

    setMessages(testMessages);
  }, []);

  // Persist session ID across renders
  const sessionIdRef = useRef(generateSessionId());

  const isChatMode = messages.length > 0 || isLoading;
  const isSplitScreen = isOpen && panelView === 'computer';
  const isOverlayOpen = isOpen && panelView === 'thoughts';

  const handleSendMessage = async (text: string, mode?: string) => {
    // Determine if this is a web search request
    const isWebSearch = !!mode; // If mode is provided, it's a web search
    const searchMode = mode as SearchMode | undefined;

    // 1. Add User Message
    const userMsg: Message = { role: 'user', content: text };

    // 2. Add Empty Agent Message with Loading State
    const agentMsg: Message = {
      role: 'agent',
      content: '',
      isStreaming: true,
      thinkingSteps: [],
      isWebSearch,           // Set web search flag
      mode: searchMode       // Set search mode
    };

    setMessages((prev) => [...prev, userMsg, agentMsg]);
    setIsLoading(true);

    // 3. Call Backend with mode
    await sendMessageToAgent(
      text,
      {
        // Handle Answer Token
        onToken: (token) => {
          setMessages((prev) => {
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
          setMessages((prev) => {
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
          setIsLoading(false);
          setMessages((prev) => {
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
          setIsLoading(false);
          setMessages((prev) => {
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
      sessionIdRef.current,
      mode // Pass mode to API
    );
  };

  return (
    <div className="w-full h-full flex overflow-hidden bg-light-bg dark:bg-dark-bg relative">

      <div className={`
        relative h-full transition-all duration-300 ease-in-out flex flex-col
        ${isSplitScreen ? 'w-[40%] border-r border-light-sidebar-stroke/20 dark:border-dark-sidebar-stroke/20' : 'w-full'}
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

      <div className={`
        h-full transition-all duration-300 ease-in-out overflow-hidden
        ${isSplitScreen ? 'w-[60%] opacity-100' : 'w-0 opacity-0'}
      `}>
        <CruxEnvironment />
      </div>

      <div className={`
        absolute top-0 right-0 h-full z-40
        w-[30%] min-w-[320px] 
        bg-light-bg dark:bg-dark-bg
        border-l border-light-sidebar-stroke/20 dark:border-dark-sidebar-stroke/20
        shadow-2xl
        transition-transform duration-300 ease-in-out
        ${isOverlayOpen ? 'translate-x-0' : 'translate-x-full'}
      `}>
        <ThoughtSidebar />
      </div>

    </div>
  );
};

export default ChatPage;