import { useChat } from './context/ChatContext';
import { useTheme } from './context/ThemeContext';
import TopBar from './components/TopBar';
import WelcomeScreen from './components/WelcomeScreen';
import ChatView from './components/ChatView';
import ChatInput from './components/ChatInput';

function AppContent() {
  const { messages, error } = useChat();
  const { theme } = useTheme();
  const hasMsgs = messages.length > 0;

  return (
    <div
      className={`h-full flex flex-col ${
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
