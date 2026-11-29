import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'katex/dist/katex.min.css'
import './index.css'
import App from './App.tsx'
import OverlayApp from './OverlayApp.tsx'
import AnnotationApp from './AnnotationApp.tsx'
import AppErrorBoundary from './components/AppErrorBoundary'
import { initApiClient } from './api/axiosClient'
import { initHostedClient } from './api/hostedClient'

const params = new URLSearchParams(window.location.search);
const isOverlay = params.get('overlay') === 'true';
const isAnnotation = params.get('annotation') === 'true';
if (isOverlay || isAnnotation) document.documentElement.classList.add('overlay');

if (isAnnotation) {
  // The annotation surface is a pure IPC-driven SVG layer — no API clients,
  // no providers. Skipping init keeps the lazy window cheap to create.
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <AnnotationApp />
    </StrictMode>,
  );
} else {
  // Resolve the local + hosted base URLs from Electron BEFORE the first render so
  // every subsequent API call hits the right host. In a non-Electron browser
  // dev the IPC bridge is absent and both clients keep their bootstrap defaults.
  await Promise.all([initApiClient(), initHostedClient()]);

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <AppErrorBoundary>
        {isOverlay ? <OverlayApp /> : <App />}
      </AppErrorBoundary>
    </StrictMode>,
  );
}
