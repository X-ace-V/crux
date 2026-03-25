import { useState, useCallback, useRef } from 'react';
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

  // Drag-and-drop state (same pattern as desktop ChatPage.tsx)
  const [isDragging, setIsDragging] = useState(false);
  const [droppedFiles, setDroppedFiles] = useState<File[] | null>(null);
  const dragCounter = useRef(0);

  const handleDragEnter = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter.current++;
    if (e.dataTransfer.types.includes('Files')) {
      setIsDragging(true);
    }
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter.current--;
    if (dragCounter.current === 0) {
      setIsDragging(false);
    }
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter.current = 0;
    setIsDragging(false);

    const files = Array.from(e.dataTransfer.files).filter(f => f.type.startsWith('image/'));
    if (files.length > 0) {
      setDroppedFiles(files);
    }
  }, []);

  const clearDroppedFiles = useCallback(() => {
    setDroppedFiles(null);
  }, []);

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
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Drop overlay */}
      {isDragging && (
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center bg-black/60 backdrop-blur-sm pointer-events-none">
          <p className="text-white text-lg font-medium font-satoshi">
            Drop images here
          </p>
        </div>
      )}

      <TopBar />

      {hasMsgs ? <ChatView /> : <WelcomeScreen />}

      {error && (
        <div className="mx-3 mb-1 px-3 py-2 text-xs rounded-lg bg-red-500/10 text-red-400 border border-red-500/20">
          {error}
        </div>
      )}

      <ChatInput
        externalFiles={droppedFiles}
        onExternalFilesProcessed={clearDroppedFiles}
      />
    </div>
  );
}

export default function App() {
  return <AppContent />;
}
