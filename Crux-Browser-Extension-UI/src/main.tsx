import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { ThemeProvider } from './context/ThemeContext'
import { PairingProvider } from './context/PairingContext'
import { BackendStatusProvider } from './context/BackendStatusContext'
import { BrowserLockProvider } from './context/BrowserLockContext'
import { ChatProvider } from './context/ChatContext'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <PairingProvider>
        <BackendStatusProvider>
          <BrowserLockProvider>
            <ChatProvider>
              <App />
            </ChatProvider>
          </BrowserLockProvider>
        </BackendStatusProvider>
      </PairingProvider>
    </ThemeProvider>
  </StrictMode>,
)
