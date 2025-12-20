import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { ThemeProvider } from './context/ThemeContext';
import { EnvironmentProvider } from './context/EnvironmentContext';
import MainLayout from './layouts/MainLayout';
import ChatPage from './pages/ChatPage';
import SearchPage from './pages/SearchPage';
import ProfilePage from './pages/ProfilePage';

function App() {
  return (
    // 1. Wrap entire app in ThemeProvider so dark mode works everywhere
    <ThemeProvider>
      <EnvironmentProvider>
        <BrowserRouter>
          <Routes>
            {/* 2. Main Layout wraps all these routes (Sidebar stays persistent) */}
            <Route path="/" element={<MainLayout />}>
              
              {/* Default Path: Chat Interface */}
              <Route index element={<ChatPage />} />
              
              {/* Other Features */}
              <Route path="search" element={<SearchPage />} />
              <Route path="profile" element={<ProfilePage />} />
              
              {/* Redirect unknown routes to home */}
              <Route path="*" element={<Navigate to="/" replace />} />
              
            </Route>
            
            {/* Future: Login routes would go outside MainLayout (no sidebar) */}
            {/* <Route path="/login" element={<LoginPage />} /> */}
            
          </Routes>
        </BrowserRouter>
      </EnvironmentProvider>
    </ThemeProvider>
  );
}

export default App;