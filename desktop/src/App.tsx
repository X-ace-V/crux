import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { ThemeProvider } from './context/ThemeContext';
import { EnvironmentProvider } from './context/EnvironmentContext';
import MainLayout from './layouts/MainLayout';
import ChatPage from './pages/ChatPage';
import SearchPage from './pages/SearchPage';
import SettingsPage from './pages/SettingsPage';
import AuthPage from './pages/AuthPage';
import { CoworkProvider } from './context/CoworkContext';
import { useEffect, useState } from 'react';
import { getSession } from './api/authApi';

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

function App() {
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
                <MainLayout />
              </AuthGuard>
            }>
              <Route index element={
                <CoworkProvider>
                  <ChatPage />
                </CoworkProvider>
              } />

              <Route path="c/:sessionId" element={
                <CoworkProvider>
                  <ChatPage />
                </CoworkProvider>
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
