import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { ThemeProvider } from './context/ThemeContext';
import { EnvironmentProvider } from './context/EnvironmentContext';
import MainLayout from './layouts/MainLayout';
import ChatPage from './pages/ChatPage';
import SearchPage from './pages/SearchPage';
import ProfilePage from './pages/ProfilePage';
import { CoworkProvider } from './context/CoworkContext';

function App() {
  return (
    <ThemeProvider>
      <EnvironmentProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<MainLayout />}>

              {/* Default Path: Chat Interface */}
              <Route index element={<ChatPage />} />

              {/* Chat Session with ID */}
              <Route path="c/:sessionId" element={<ChatPage />} />

              <Route path="cowork" element={
                  <CoworkProvider>
                    <ChatPage />
                  </CoworkProvider>
                }
              />

              {/* Cowork Session with ID */}
              <Route path="cowork/:sessionId" element={
                  <CoworkProvider>
                    <ChatPage />
                  </CoworkProvider>
                }
              />
              
              <Route path="search" element={<SearchPage />} />
              <Route path="profile" element={<ProfilePage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
              
            </Route>            
          </Routes>
        </BrowserRouter>
      </EnvironmentProvider>
    </ThemeProvider>
  );
}

export default App;