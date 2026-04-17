import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { ThemeProvider } from './context/ThemeContext'
import { AuthProvider } from './context/AuthContext'
import { BackendStatusProvider } from './context/BackendStatusContext'
import { ChatProvider } from './context/ChatContext'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <AuthProvider>
        <BackendStatusProvider>
          <ChatProvider>
            <App />
          </ChatProvider>
        </BackendStatusProvider>
      </AuthProvider>
    </ThemeProvider>
  </StrictMode>,
)
