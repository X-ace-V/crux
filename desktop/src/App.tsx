import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { ThemeProvider } from './context/ThemeContext';
import { EnvironmentProvider } from './context/EnvironmentContext';
import MainLayout from './layouts/MainLayout';
import ChatPage from './pages/ChatPage';
import SearchPage from './pages/SearchPage';
import SettingsPage from './pages/SettingsPage';
import { CoworkProvider } from './context/CoworkContext';

function App() {
  return (
    <ThemeProvider>
      <EnvironmentProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<MainLayout />}>

              {/* Default Path: Cowork Mode */}
              <Route index element={
                <CoworkProvider>
                  <ChatPage />
                </CoworkProvider>
              } />

              {/* Cowork Session with ID */}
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