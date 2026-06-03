import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'katex/dist/katex.min.css'
import './index.css'
import App from './App.tsx'
import OverlayApp from './OverlayApp.tsx'
import { initApiClient } from './api/axiosClient'
import { initHostedClient } from './api/hostedClient'

const params = new URLSearchParams(window.location.search);
const isOverlay = params.get('overlay') === 'true';
// Which overlay panel this window renders: 'answer' = the standalone response
// box window; anything else (incl. none) = the control window (pill + menus).
const overlayPanel = params.get('panel') ?? 'control';
if (isOverlay) document.documentElement.classList.add('overlay');

// Resolve the local + hosted base URLs from Electron BEFORE the first render so
// every subsequent API call hits the right host. In a non-Electron browser
// dev the IPC bridge is absent and both clients keep their bootstrap defaults.
await Promise.all([initApiClient(), initHostedClient()]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isOverlay ? <OverlayApp panel={overlayPanel} /> : <App />}
  </StrictMode>,
)
