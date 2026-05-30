import { useState, useCallback, useRef, useEffect } from 'react';
import { useAuth } from './context/AuthContext';
import { useChat } from './context/ChatContext';
import { useTheme } from './context/ThemeContext';
import AuthPage from './pages/AuthPage';
import TopBar from './components/TopBar';
import WelcomeScreen from './components/WelcomeScreen';
import ChatView from './components/ChatView';
import ChatInput from './components/ChatInput';
import CompanionBanner from './components/CompanionBanner';
import BrowserBusyBanner from './components/BrowserBusyBanner';
import CruxLogoLoader from './components/CruxLogoLoader';
import UpgradeRequired from './components/UpgradeRequired';
import { fetchJSON } from './lib/api';

function AppContent() {
  const { isAuthenticated, isPaid, isLoading: authLoading } = useAuth();
  const { messages, error, errorTone, clearError } = useChat();
  const { theme } = useTheme();
  const hasMsgs = messages.length > 0;
  const errorTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const warmupFiredRef = useRef(false);

  useEffect(() => {
    clearTimeout(errorTimerRef.current);
    if (error) {
      errorTimerRef.current = setTimeout(clearError, errorTone === 'warning' ? 8000 : 3000);
    }
    return () => clearTimeout(errorTimerRef.current);
  }, [error, errorTone, clearError]);

  // Pre-spawn OpenCode + Chrome MCP the moment we know the user is authenticated,
  // mirroring the desktop app's POST /api/start-session on mount. The backend
  // warms the user's most-recent session in the background so the first chat
  // message lands on an already-warm server instead of paying spawn cost.
  useEffect(() => {
    // Skip warmup for unpaid users — /agent/start-session 402s for them.
    if (authLoading || !isAuthenticated || !isPaid || warmupFiredRef.current) return;
    warmupFiredRef.current = true;
    fetchJSON('POST', '/agent/start-session').catch(() => {
      // Warmup is best-effort — failures are logged server-side.
    });
  }, [isAuthenticated, isPaid, authLoading]);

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

  // Auth loading splash — the panel paints white before the theme is applied,
  // so force a black logo loader for contrast.
  if (authLoading) {
    return (
      <div className="h-full flex items-center justify-center bg-light-bg">
        <CruxLogoLoader color="#000000" size={40} />
      </div>
    );
  }

  // Not authenticated — show auth page
  if (!isAuthenticated) {
    return <AuthPage />;
  }

  // Authenticated but not Crux Pro — gate the entire agent surface behind the
  // upgrade prompt. The backend 402s /agent/* for these users anyway; this just
  // mirrors it so they see why instead of silent failures.
  if (!isPaid) {
    return (
      <div
        className={`h-full flex flex-col ${
          theme === 'dark' ? 'bg-dark-bg text-white' : 'bg-light-bg text-light-text-primary'
        }`}
      >
        <TopBar />
        <UpgradeRequired />
      </div>
    );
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

      <CompanionBanner />
      <BrowserBusyBanner />

      {hasMsgs ? <ChatView /> : <WelcomeScreen />}

      {error && (
        <div
          className={`mx-3 mb-1 px-3 py-2 text-xs rounded-lg border flex items-center justify-between gap-2 ${
            errorTone === 'warning'
              ? 'bg-amber-500/10 text-amber-300 border-amber-500/25'
              : 'bg-red-500/10 text-red-400 border-red-500/20'
          }`}
        >
          <span className="leading-snug">{error}</span>
          <button
            onClick={clearError}
            className={`shrink-0 p-0.5 rounded transition-colors ${
              errorTone === 'warning' ? 'hover:bg-amber-500/20' : 'hover:bg-red-500/20'
            }`}
            aria-label="Dismiss"
          >
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <path d="M3.5 3.5l7 7M10.5 3.5l-7 7"/>
            </svg>
          </button>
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
