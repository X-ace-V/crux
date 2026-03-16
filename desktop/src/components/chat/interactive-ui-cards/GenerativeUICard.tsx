import { useState, useEffect, useCallback, useRef } from 'react';
import { useTheme } from '../../../context/ThemeContext';
import type { McpAppCardProps } from './shared';

const MAX_HEIGHT = 500;

const GenerativeUICard = ({ app }: McpAppCardProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [iframeHeight, setIframeHeight] = useState(350);
  const [isLoaded, setIsLoaded] = useState(false);

  const html = app.html || '';

  const buildSrcDoc = useCallback(() => {
    const text = isDark ? '#e0e0e0' : '#1a1a1a';
    const bg = isDark ? '#1e1e1e' : '#ffffff';
    const font = "'Satoshi', 'Inter', system-ui, sans-serif";

    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://unpkg.com https://d3js.org; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://unpkg.com https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com https://cdn.jsdelivr.net; img-src 'self' data: blob: https:;">
<style>
:root { --bg: ${bg}; --text: ${text}; --font: ${font}; }
*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
html, body { background: transparent; overflow: hidden; }
body {
  color: var(--text);
  font-family: var(--font);
  width: 100%;
  padding: 12px;
}
body.scrollable { overflow-y: auto !important; }
body::-webkit-scrollbar { width: 4px; }
body::-webkit-scrollbar-thumb { background: rgba(128,128,128,0.3); border-radius: 4px; }
body::-webkit-scrollbar-track { background: transparent; }
</style>
</head>
<body>
${html}
<script>
(function() {
  var last = 0;
  function report() {
    var h = Math.ceil(document.body.scrollHeight);
    if (h !== last && h > 0) { last = h; window.parent.postMessage({ type: 'gen-ui-resize', height: h }, '*'); }
  }
  var ro = new ResizeObserver(report);
  ro.observe(document.body);
  // Staggered reports to catch late-rendering libraries like Chart.js
  setTimeout(report, 150);
  setTimeout(report, 500);
  setTimeout(report, 1000);
  // After iframe is sized by parent, check if content overflows viewport and enable scroll
  function enableScrollIfNeeded() {
    if (document.body.scrollHeight > window.innerHeight + 10) {
      document.body.classList.add('scrollable');
    }
  }
  setTimeout(enableScrollIfNeeded, 300);
  setTimeout(enableScrollIfNeeded, 700);
  setTimeout(enableScrollIfNeeded, 1200);
})();
</script>
</body>
</html>`;
  }, [html, isDark]);

  useEffect(() => {
    const handler = (e: MessageEvent) => {
      if (e.data?.type === 'gen-ui-resize' && typeof e.data.height === 'number') {
        setIframeHeight(Math.min(e.data.height, MAX_HEIGHT));
      }
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, []);

  if (!html) return null;

  return (
    <div
      className={`
        rounded-2xl overflow-hidden
        border border-light-sidebar-stroke/30 dark:border-dark-sidebar-stroke/30
        shadow-sm
        bg-white dark:bg-[#1e1e1e]
      `}
    >
      <div className="relative" style={{ height: iframeHeight }}>
        {!isLoaded && (
          <div className="absolute inset-0 flex items-center justify-center z-10">
            <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin opacity-30" />
          </div>
        )}
        <iframe
          ref={iframeRef}
          srcDoc={buildSrcDoc()}
          sandbox="allow-scripts"
          className="w-full h-full border-0 block"
          style={{ background: 'transparent' }}
          title={app.title || 'Visualization'}
          onLoad={() => setIsLoaded(true)}
        />
      </div>
    </div>
  );
};

export default GenerativeUICard;
