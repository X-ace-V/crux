import { BrowserRouter, Routes, Route, Navigate, useNavigate } from 'react-router-dom';
import { ThemeProvider } from './context/ThemeContext';
import { EnvironmentProvider } from './context/EnvironmentContext';
import { TabProvider } from './context/TabContext';
import MainLayout from './layouts/MainLayout';
import ChatPage from './pages/ChatPage';
import SearchPage from './pages/SearchPage';
import SettingsPage from './pages/SettingsPage';
import AuthPage from './pages/AuthPage';
import TelegramAuthPage from './pages/TelegramAuthPage';
import DiscordAuthPage from './pages/DiscordAuthPage';
import AuthCallbackPage from './pages/AuthCallbackPage';
import { CoworkProvider } from './context/CoworkContext';
import { UserProvider } from './context/UserContext';
import RouteSync from './components/RouteSync';
import TabSessionBridge from './components/TabSessionBridge';
import { useEnvironment } from './context/EnvironmentContext';
import { useCowork } from './context/CoworkContext';
import { useCallback, useEffect, useState } from 'react';
import { getSession } from './api/authApi';
import { useOverlayShortcut } from './hooks/useOverlayShortcut';

function AuthGuard({ children }: { children: React.ReactNode }) {
  const [checking, setChecking] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);

  useEffect(() => {
    getSession().then((session) => {
      setAuthenticated(!!session);
      setChecking(false);
    });
  }, []);

  if (checking) return null;
  if (!authenticated) return <Navigate to="/auth/login" replace />;
  return <>{children}</>;
}

function AppShell() {
  const { setOverlayMode } = useEnvironment();
  const { sessionId } = useCowork();
  const navigate = useNavigate();

  // Ctrl+Shift+Space (Cmd+Shift+Space on macOS) -> enter overlay
  const enterOverlay = useCallback(() => {
    setOverlayMode(true, { sessionId });
  }, [sessionId, setOverlayMode]);
  useOverlayShortcut(enterOverlay);

  // Listen for overlay session sync — when overlay closes, force-reload session from DB
  useEffect(() => {
    const cleanup = window.electronAPI?.onOverlaySessionUpdate?.((returnedSessionId) => {
      if (returnedSessionId) {
        // Dispatch event so session hook force-reloads from DB
        window.dispatchEvent(new CustomEvent('overlay-session-return', { detail: { sessionId: returnedSessionId } }));
        navigate(`/c/${returnedSessionId}`, { replace: true });
      }
    });
    return () => cleanup?.();
  }, [navigate]);

  return (
    <>
      <TabSessionBridge />
      <MainLayout />
    </>
  );
}

function App() {
  return (
    <ThemeProvider>
      <EnvironmentProvider>
        <BrowserRouter>
          <Routes>
            {/* Auth pages -- no layout, no guard */}
            <Route path="/auth/login" element={<AuthPage mode="login" />} />
            <Route path="/auth/signup" element={<AuthPage mode="signup" />} />
            <Route path="/telegram-auth/:token" element={<TelegramAuthPage />} />
            <Route path="/discord-auth/:token" element={<DiscordAuthPage />} />
            <Route path="/auth/callback" element={<AuthCallbackPage />} />

            {/* Protected routes */}
            <Route path="/" element={
              <AuthGuard>
                <UserProvider>
                  <TabProvider>
                    <CoworkProvider>
                      <AppShell />
                    </CoworkProvider>
                  </TabProvider>
                </UserProvider>
              </AuthGuard>
            }>
              <Route index element={
                <>
                  <RouteSync />
                  <ChatPage />
                </>
              } />

              <Route path="c/:sessionId" element={
                <>
                  <RouteSync />
                  <ChatPage />
                </>
              } />

              <Route path="search" element={
                <>
                  <RouteSync />
                  <ChatPage />
                  <SearchPage />
                </>
              } />
              <Route path="settings/:tab?" element={<SettingsPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </EnvironmentProvider>
    </ThemeProvider>
  );
}

export default App;
