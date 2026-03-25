import { useAuth } from './context/AuthContext';
import { useChat } from './context/ChatContext';
import { useTheme } from './context/ThemeContext';
import AuthPage from './pages/AuthPage';
import TopBar from './components/TopBar';
import WelcomeScreen from './components/WelcomeScreen';
import ChatView from './components/ChatView';
import ChatInput from './components/ChatInput';

function AppContent() {
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const { messages, error } = useChat();
  const { theme } = useTheme();
  const hasMsgs = messages.length > 0;

  // Auth loading spinner
  if (authLoading) {
    return (
      <div className={`h-full flex items-center justify-center ${theme === 'dark' ? 'bg-dark-bg' : 'bg-light-bg'}`}>
        <span className="text-sm text-light-text-secondary dark:text-dark-text-secondary animate-text-shimmer">
          Loading...
        </span>
      </div>
    );
  }

  // Not authenticated — show auth page
  if (!isAuthenticated) {
    return <AuthPage />;
  }

  // Authenticated — show chat UI
  return (
    <div
      className={`h-full flex flex-col relative ${
        theme === 'dark' ? 'bg-dark-bg text-white' : 'bg-light-bg text-light-text-primary'
      }`}
    >
      <TopBar />

      {hasMsgs ? <ChatView /> : <WelcomeScreen />}

      {error && (
        <div className="mx-3 mb-1 px-3 py-2 text-xs rounded-lg bg-red-500/10 text-red-400 border border-red-500/20">
          {error}
        </div>
      )}

      <ChatInput />
    </div>
  );
}

export default function App() {
  return <AppContent />;
}
