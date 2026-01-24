import { useState, useEffect } from 'react';
import { useNavigate, useParams, useLocation } from 'react-router-dom';

interface ChatSession {
  id: string;
  title: string;
  created_at: string;
}

const API_URL = 'http://localhost:5000/api';

const ChatHistoryList = ({ isExpanded }: { isExpanded: boolean }) => {
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const navigate = useNavigate();
  const location = useLocation();
  const { sessionId: activeSessionId } = useParams<{ sessionId: string }>();

  // Fetch sessions on mount, when sidebar expands, or when route changes
  useEffect(() => {
    if (isExpanded) {
      fetchSessions();
    }
  }, [isExpanded, location.pathname]);

  // Listen for new chat creation to refresh list
  useEffect(() => {
    const handleNewChat = () => {
      fetchSessions();
    };

    window.addEventListener('new-chat-created', handleNewChat);
    return () => {
      window.removeEventListener('new-chat-created', handleNewChat);
    };
  }, []);

  const fetchSessions = async () => {
    try {
      setIsLoading(true);
      const response = await fetch(`${API_URL}/sessions`);
      if (!response.ok) throw new Error('Failed to fetch sessions');
      const data = await response.json();
      setSessions(data);
    } catch (error) {
      console.error('Error fetching sessions:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSessionClick = (sessionId: string) => {
    navigate(`/c/${sessionId}`);
  };

  return (
    <div className={`
      flex-1 w-full overflow-y-auto custom-scrollbar px-3 py-4 mt-2
      transition-opacity duration-500 ease-in-out
      ${isExpanded ? 'opacity-100 delay-200' : 'opacity-0 pointer-events-none'}
    `}>
      <div className="text-xs font-semibold text-gray-500 mb-2 px-2">Your chats</div>
      <div className="flex flex-col gap-0.5">
        {isLoading ? (
          <div className="text-sm text-gray-500 px-2 py-2">Loading...</div>
        ) : sessions.length === 0 ? (
          <div className="text-sm text-gray-500 px-2 py-2">No chats yet</div>
        ) : (
          sessions.map((session) => (
            <button 
              key={session.id}
              onClick={() => handleSessionClick(session.id)}
              className={`
                text-left text-sm px-2 py-2 rounded-lg truncate transition-colors cursor-pointer
                ${activeSessionId === session.id 
                  ? 'bg-[#CAE8BD] dark:bg-dark-circle-bg text-gray-900 dark:text-white' 
                  : 'text-gray-700 dark:text-gray-300 hover:bg-[#CAE8BD] dark:hover:bg-dark-circle-bg'
                }
              `}
            >
              {session.title}
            </button>
          ))
        )}
      </div>
    </div>
  );
};

export default ChatHistoryList;