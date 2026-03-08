import { useState, useEffect, useMemo } from 'react';
import { useTheme } from '../../../context/ThemeContext';
import RemotionIcon from '../../../assets/remotion.svg';
import ExpandWhite from '../../../assets/expand-white.svg';
import ExpandBlack from '../../../assets/expand-black.svg';
import { ExpandedOverlay } from './shared';
import type { McpAppCardProps } from './shared';

const RemotionCard = ({ app }: McpAppCardProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const expandIcon = isDark ? ExpandWhite : ExpandBlack;
  const [expanded, setExpanded] = useState(false);
  const [showCode, setShowCode] = useState(false);
  const [codeCopied, setCodeCopied] = useState(false);

  // Compiled player HTML (fetched from backend)
  const [playerHtml, setPlayerHtml] = useState<string | null>(null);
  const [compileLoading, setCompileLoading] = useState(false);
  const [compileError, setCompileError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  const compositionId = app.compositionId || 'MainComposition';
  const sourceCode = app.sourceCode || '';
  const renderStatus = app.renderStatus || 'pending';
  const hasFiles = !!(app.files && Object.keys(app.files).length > 0);
  const hasSource = sourceCode.length > 0 || hasFiles;

  // Stable key including source AND metadata — changes trigger recompilation
  const compilationKey = useMemo(() => {
    const src = hasFiles ? JSON.stringify(app.files) : sourceCode;
    return `${src}::${app.durationInFrames || 0}::${app.fps || 0}`;
  }, [app.files, sourceCode, hasFiles, app.durationInFrames, app.fps]);

  // Compile source code via backend — single effect with AbortController to prevent races
  useEffect(() => {
    if (!hasSource || showCode) {
      setPlayerHtml(null);
      setCompileLoading(false);
      setCompileError(null);
      return;
    }

    // Reset and start fresh compilation
    setPlayerHtml(null);
    setCompileLoading(true);
    setCompileError(null);

    const controller = new AbortController();

    const body = {
      ...(hasFiles ? { files: app.files } : { sourceCode }),
      durationInFrames: app.durationInFrames,
      fps: app.fps,
      width: app.width,
      height: app.height,
    };

    fetch('http://localhost:3000/api/mcp/remotion-compile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(body),
      signal: controller.signal,
    })
      .then((res) => {
        if (!res.ok) return res.json().then((d: { error?: string }) => { throw new Error(d.error || `HTTP ${res.status}`); });
        return res.text();
      })
      .then((html) => {
        setPlayerHtml(html);
        setCompileLoading(false);
      })
      .catch((err) => {
        if (err.name === 'AbortError') return; // Cancelled by cleanup — ignore
        console.error('[Remotion] Compile failed:', err);
        setCompileError(err.message || 'Compilation failed');
        setCompileLoading(false);
      });

    return () => controller.abort();
  }, [compilationKey, showCode, retryKey]);

  useEffect(() => {
    if (!expanded) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [expanded]);

  const handleCopyCode = () => {
    if (sourceCode) {
      navigator.clipboard.writeText(sourceCode).then(() => {
        setCodeCopied(true);
        setTimeout(() => setCodeCopied(false), 2000);
      });
    }
  };

  const handleRetryCompile = () => {
    setRetryKey((k) => k + 1);
  };

  // Status indicator color
  const statusColor = renderStatus === 'done'
    ? 'bg-green-500'
    : renderStatus === 'rendering'
      ? 'bg-yellow-500 animate-pulse'
      : renderStatus === 'error'
        ? 'bg-red-500'
        : 'bg-gray-400';

  const cardContent = (
    <div
      className={`rounded-xl overflow-hidden border ${
        isDark ? 'border-[#333]' : 'border-[#e0e0e0]'
      }`}
      style={{ width: '100%' }}
    >
      {/* Header */}
      <div
        className="flex items-center justify-between px-3 py-2"
        style={{ backgroundColor: isDark ? '#212121' : '#ffffff' }}
      >
        <div className="flex items-center gap-2">
          <img src={RemotionIcon} alt="Remotion" className="w-5 h-5 rounded" />
          <span
            className={`text-sm font-medium font-family-satoshi ${
              isDark ? 'text-white' : 'text-light-text-primary'
            }`}
          >
            Remotion
          </span>
          <span className={`text-xs font-family-satoshi ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
            {compositionId}
          </span>
          <div className={`w-2 h-2 rounded-full ${statusColor}`} title={`Status: ${renderStatus}`} />
        </div>

        <div className="flex items-center gap-1">
          {/* Code toggle */}
          {hasSource && (
            <button
              onClick={() => setShowCode(!showCode)}
              className={`px-2 py-1 text-xs font-medium font-family-satoshi rounded-md transition-all cursor-pointer ${
                showCode
                  ? (isDark ? 'bg-[#0B84F3]/20 text-[#0B84F3]' : 'bg-[#0B84F3]/20 text-[#0B84F3]')
                  : (isDark ? 'text-gray-400 hover:text-gray-200 hover:bg-white/5' : 'text-gray-500 hover:text-gray-700 hover:bg-black/5')
              }`}
            >
              {showCode ? 'Player' : 'Code'}
            </button>
          )}

          <button
            onClick={() => setExpanded(!expanded)}
            className="p-1 rounded hover:bg-white/10 transition-colors cursor-pointer"
            title={expanded ? 'Collapse' : 'Expand'}
          >
            <img src={expandIcon} alt="Expand" className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div
        className={`${isDark ? 'bg-[#1a1a1a]' : 'bg-[#f5f5f5]'}`}
        style={{ height: expanded ? '75vh' : '350px' }}
      >
        {showCode ? (
          /* Source code view */
          <div className="relative h-full flex flex-col">
            <div className="flex items-center justify-between px-3 py-1.5 shrink-0" style={{ borderBottom: isDark ? '1px solid #333' : '1px solid #e0e0e0' }}>
              <span className={`text-xs font-family-satoshi ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
                {app.filePath || 'Remotion Component'} {sourceCode.length > 0 && `\u2022 ${(sourceCode.length / 1024).toFixed(1)} KB`}
              </span>
              <button
                onClick={handleCopyCode}
                className={`flex items-center gap-1.5 px-2 py-1 rounded text-xs font-family-satoshi cursor-pointer transition-all ${
                  codeCopied
                    ? 'bg-green-500/20 text-green-400'
                    : isDark ? 'bg-white/10 text-gray-300 hover:bg-white/15' : 'bg-black/5 text-gray-600 hover:bg-black/10'
                }`}
              >
                {codeCopied ? 'Copied!' : 'Copy'}
              </button>
            </div>
            <pre
              className={`flex-1 overflow-auto p-3 text-xs font-mono leading-relaxed ${
                isDark ? 'text-gray-300' : 'text-gray-700'
              }`}
              style={{ scrollbarWidth: 'thin', tabSize: 2 }}
            >
              <code>{sourceCode}</code>
            </pre>
          </div>
        ) : (
          /* Player view — compiled via backend */
          <div className="relative w-full h-full">
            {compileLoading && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 z-10">
                <div className="w-6 h-6 border-2 border-[#0B84F3] border-t-transparent rounded-full animate-spin" />
                <span className={`text-xs font-family-satoshi ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
                  Compiling Remotion code...
                </span>
              </div>
            )}
            {compileError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 z-10">
                <img src={RemotionIcon} alt="Remotion" className="w-12 h-12 opacity-50 rounded-lg" />
                <span className={`text-sm font-family-satoshi ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
                  Compilation failed
                </span>
                <span className={`text-xs font-family-satoshi max-w-xs text-center ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>
                  {compileError}
                </span>
                <button
                  onClick={handleRetryCompile}
                  className={`text-xs px-3 py-1.5 rounded-lg cursor-pointer ${isDark ? 'bg-white/10 text-gray-300 hover:bg-white/15' : 'bg-black/5 text-gray-600 hover:bg-black/10'}`}
                >
                  Retry
                </button>
              </div>
            )}
            {!hasSource && !compileLoading && !compileError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
                <img src={RemotionIcon} alt="Remotion" className="w-12 h-12 opacity-50 rounded-lg" />
                <span className={`text-sm font-family-satoshi ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
                  {renderStatus === 'error' ? 'Video creation failed' : 'No source code available'}
                </span>
                {renderStatus === 'error' && app.textContent && (
                  <span className={`text-xs font-family-satoshi max-w-xs text-center ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>
                    {app.textContent.slice(0, 200)}
                  </span>
                )}
              </div>
            )}
            {playerHtml && (
              <iframe
                srcDoc={playerHtml}
                sandbox="allow-scripts allow-same-origin"
                className="w-full h-full border-0"
                title={`Remotion: ${compositionId}`}
                style={{ backgroundColor: '#0a0a0a' }}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );

  if (expanded) {
    return (
      <ExpandedOverlay onClose={() => setExpanded(false)}>
        {cardContent}
      </ExpandedOverlay>
    );
  }

  return cardContent;
};

export default RemotionCard;
