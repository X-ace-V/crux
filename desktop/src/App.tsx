import { BrowserRouter, Routes, Route, Navigate, Outlet } from 'react-router-dom';
import { ThemeProvider } from './context/ThemeContext';
import { EnvironmentProvider } from './context/EnvironmentContext';
import MainLayout from './layouts/MainLayout';
import ChatPage from './pages/ChatPage';
import SearchPage from './pages/SearchPage';
import SettingsPage from './pages/SettingsPage';
import AuthPage from './pages/AuthPage';
import { CoworkProvider } from './context/CoworkContext';
import RouteSync from './components/RouteSync';
import OverlayRoot from './components/overlay/OverlayRoot';
import { useEnvironment } from './context/EnvironmentContext';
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
  const { isOverlayMode, setOverlayMode } = useEnvironment();

  const toggleOverlay = useCallback(() => {
    setOverlayMode(!isOverlayMode);
  }, [isOverlayMode, setOverlayMode]);

  useOverlayShortcut(toggleOverlay);

  return (
    <CoworkProvider>
      {/* Always render Outlet so RouteSync can mount even in overlay mode */}
      {isOverlayMode ? (
        <>
          {/* Hidden container keeps route children (RouteSync) mounted */}
          <div style={{ display: 'none' }}><Outlet /></div>
          <OverlayRoot />
        </>
      ) : (
        <MainLayout />
      )}
    </CoworkProvider>
  );
}

function useMaximizeState() {
  useEffect(() => {
    const cleanup = window.electronAPI?.onMaximizeChanged?.((maximized) => {
      const root = document.getElementById('root');
      if (root) {
        root.classList.toggle('maximized', maximized);
      }
    });
    return () => cleanup?.();
  }, []);
}

function App() {
  useMaximizeState();

  return (
    <ThemeProvider>
      <EnvironmentProvider>
        <BrowserRouter>
          <Routes>
            {/* Auth pages — no layout, no guard */}
            <Route path="/auth/login" element={<AuthPage mode="login" />} />
            <Route path="/auth/signup" element={<AuthPage mode="signup" />} />

            {/* Protected routes */}
            <Route path="/" element={
              <AuthGuard>
                <AppShell />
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

              <Route path="search" element={<SearchPage />} />
              <Route path="settings" element={<SettingsPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </EnvironmentProvider>
    </ThemeProvider>
  );
}

export default App;
