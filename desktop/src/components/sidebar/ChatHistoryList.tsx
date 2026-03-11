import { useState, useEffect } from 'react';
import { useNavigate, useParams, useLocation } from 'react-router-dom';
import { useTabs } from '../../context/TabContext';

interface ChatSession {
  id: string;
  title: string | null;
  mode?: 'sandbox' | 'opencode';
  created_at?: string;
  createdAt?: string;
  updatedAt?: string;
}

const COWORK_API_URL = 'http://localhost:3000/api';

const ChatHistoryList = ({ isExpanded }: { isExpanded: boolean }) => {
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const navigate = useNavigate();
  const location = useLocation();
  const { sessionId: activeSessionId } = useParams<{ sessionId: string }>();
  const { tabs, switchTab, addTab } = useTabs();

  // Fetch sessions on mount, when sidebar expands, or when route changes
  useEffect(() => {
    if (isExpanded) {
      fetchSessions();
    }
  }, [isExpanded, location.pathname]);

  // Listen for new chat creation to refresh list
  useEffect(() => {
    const handleRefresh = () => {
      fetchSessions();
    };

    window.addEventListener('new-chat-created', handleRefresh);
    window.addEventListener('session-title-updated', handleRefresh);

    return () => {
      window.removeEventListener('new-chat-created', handleRefresh);
      window.removeEventListener('session-title-updated', handleRefresh);
    };
  }, []);

  const fetchSessions = async () => {
    try {
      setIsLoading(true);

      const coworkRes = await fetch(`${COWORK_API_URL}/sessions`, { credentials: 'include' });

      const allSessions: ChatSession[] = [];

      if (coworkRes.ok) {
        const coworkData = await coworkRes.json();
        const coworkSessions = (coworkData.sessions || []).map((s: ChatSession) => ({
          ...s,
          created_at: s.createdAt,
          title: s.title || 'New conversation',
        }));
        allSessions.push(...coworkSessions);
      }

      // Sort by created_at descending (newest first)
      allSessions.sort((a, b) => {
        const dateA = new Date(a.created_at || a.createdAt || 0).getTime();
        const dateB = new Date(b.created_at || b.createdAt || 0).getTime();
        return dateB - dateA;
      });

      setSessions(allSessions);
    } catch (error) {
      console.error('Error fetching sessions:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSessionClick = (session: ChatSession) => {
    // If the session is already open in a tab, switch to it
    const existingTab = tabs.find((t) => t.sessionId === session.id);
    if (existingTab) {
      switchTab(existingTab.id);
    } else {
      // Open in a new tab
      addTab(session.id, session.title || 'New conversation');
    }
  };

  return (
    <div className={`
      flex-1 w-full overflow-y-auto custom-scrollbar px-3 py-4 mt-2
      transition-opacity duration-500 ease-in-out
      ${isExpanded ? 'opacity-100 delay-200' : 'opacity-0 pointer-events-none'}
    `}>
      <div className="text-xs font-family-satoshi font-bold text-[#808080] mb-2 px-2">Your chats</div>
      <div className="flex flex-col gap-0.5">
        {isLoading ? (
          <div className="flex flex-col gap-0.5">
            {[...Array(10)].map((_, i) => (
              <div key={i} className="px-2 py-2">
                <div className="h-5 w-full rounded bg-[#DBDBDB] dark:bg-dark-circle-bg overflow-hidden relative">
                  <div className="absolute inset-0 shimmer" />
                </div>
              </div>
            ))}
          </div>
        ) : sessions.length === 0 ? (
          <div className="text-sm font-family-satoshi text-[#808080] px-2 py-2">No chats yet</div>
        ) : (
          sessions.map((session) => (
            <button
              key={session.id}
              onClick={() => handleSessionClick(session)}
              className={`
                text-left text-sm px-2 py-2 rounded-lg truncate transition-colors cursor-pointer
                ${activeSessionId === session.id
                  ? 'bg-[#b9e0a6] dark:bg-dark-circle-bg text-gray-900 dark:text-white'
                  : 'text-gray-700 dark:text-gray-300 hover:bg-[#ddf6d2] dark:hover:bg-dark-input'
                }
              `}
            >
              {session.title || 'New conversation'}
            </button>
          ))
        )}
      </div>
    </div>
  );
};

export default ChatHistoryList;