import { useState, useEffect, useMemo, memo} from 'react';
import { useTheme } from '../../../context/ThemeContext';
import api from '../../../api/axiosClient';
import RemotionIcon from '../../../assets/remotion.png';
import ExpandWhite from '../../../assets/expand-white.svg';
import ExpandBlack from '../../../assets/expand-black.svg';
import CodeWhite from '../../../assets/code-white.svg';
import OpenEyeWhite from '../../../assets/open-eye-white.svg';
import OpenEye from '../../../assets/open-eye.svg';
import { ExpandedOverlay } from './shared';
import type { McpAppCardProps } from './shared';

const RemotionCard = ({ app }: McpAppCardProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const [expanded, setExpanded] = useState(false);
  const [showCode, setShowCode] = useState(false);
  const [codeCopied, setCodeCopied] = useState(false);

  // Cache the compiled player markup returned by the backend.
  const [playerHtml, setPlayerHtml] = useState<string | null>(null);
  const [compileLoading, setCompileLoading] = useState(false);
  const [compileError, setCompileError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  const compositionId = app.compositionId || 'MainComposition';
  const sourceCode = app.sourceCode || '';
  const renderStatus = app.renderStatus || 'pending';
  const hasFiles = !!(app.files && Object.keys(app.files).length > 0);
  const hasSource = sourceCode.length > 0 || hasFiles;

  // Include render metadata so dimension or timing changes trigger a fresh compile.
  const compilationKey = useMemo(() => {
    const src = hasFiles ? JSON.stringify(app.files) : sourceCode;
    return `${src}::${app.durationInFrames || 0}::${app.fps || 0}`;
  }, [app.files, sourceCode, hasFiles, app.durationInFrames, app.fps]);

  // Compile through the backend whenever the visible player inputs change.
  useEffect(() => {
    if (!hasSource || showCode) {
      setPlayerHtml(null);
      setCompileLoading(false);
      setCompileError(null);
      return;
    }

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

    api.post('/mcp/remotion-compile', body, {
      signal: controller.signal,
      responseType: 'text',
    })
      .then(({ data: html }) => {
        setPlayerHtml(html);
        setCompileLoading(false);
      })
      .catch((err) => {
        // Ignore requests canceled by effect cleanup when inputs change mid-compile.
        if (err.name === 'AbortError' || err.code === 'ERR_CANCELED') return;
        console.error('[Remotion] Compile failed:', err);
        setCompileError(err.response?.data?.error || err.message || 'Compilation failed');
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

  const statusColor = renderStatus === 'done'
    ? 'bg-green-500'
    : renderStatus === 'rendering'
      ? 'bg-yellow-500 animate-pulse'
      : renderStatus === 'error'
        ? 'bg-red-500'
        : 'bg-gray-400';

  const cardContent = (
    <div
      className={`relative group rounded-xl overflow-hidden border ${
        isDark ? 'border-[#333]' : 'border-[#e0e0e0]'
      }`}
      style={{ width: '100%' }}
    >
      <div
        className={`${isDark ? 'bg-[#1a1a1a]' : 'bg-[#f5f5f5]'}`}
        style={{ height: expanded ? '75vh' : '350px' }}
      >
        {showCode ? (
          <div className="relative h-full flex flex-col">
            <div className="flex items-center justify-between px-3 py-1.5 shrink-0" style={{ borderBottom: isDark ? '1px solid #333' : '1px solid #e0e0e0' }}>
              <span className={`text-xs font-family-satoshi truncate ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
                {app.filePath || 'Remotion Component'} {sourceCode.length > 0 && `\u2022 ${(sourceCode.length / 1024).toFixed(1)} KB`}
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  onClick={() => setShowCode(false)}
                  title="Show preview"
                  className={`w-6 h-6 flex items-center justify-center rounded cursor-pointer transition-all ${
                    isDark ? 'bg-white/10 hover:bg-white/15' : 'bg-black/5 hover:bg-black/10'
                  }`}
                >
                  <img src={isDark ? OpenEyeWhite : OpenEye} alt="" className="w-3 h-3 select-none" draggable={false} />
                </button>
                <button
                  onClick={() => setExpanded((v) => !v)}
                  title={expanded ? 'Collapse' : 'Expand'}
                  className={`w-6 h-6 flex items-center justify-center rounded cursor-pointer transition-all ${
                    isDark ? 'bg-white/10 hover:bg-white/15' : 'bg-black/5 hover:bg-black/10'
                  }`}
                >
                  <img src={isDark ? ExpandWhite : ExpandBlack} alt="" className="w-3 h-3 select-none" draggable={false} />
                </button>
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

            {hasSource && (
              <div className="absolute top-2.5 right-2.5 z-20 flex items-center gap-1.5 opacity-0 group-hover:opacity-100 transition-opacity">
                <button
                  onClick={(e) => { e.stopPropagation(); setShowCode(true); }}
                  className="w-8 h-8 flex items-center justify-center rounded-full bg-black/50 cursor-pointer hover:bg-black/70"
                  title="View code"
                >
                  <img src={CodeWhite} alt="" className="w-3.5 h-3.5 select-none" draggable={false} />
                </button>
                <button
                  onClick={(e) => { e.stopPropagation(); setExpanded((v) => !v); }}
                  className="w-8 h-8 flex items-center justify-center rounded-full bg-black/50 cursor-pointer hover:bg-black/70"
                  title={expanded ? 'Collapse' : 'Expand'}
                >
                  <img src={ExpandWhite} alt="" className="w-3.5 h-3.5 select-none" draggable={false} />
                </button>
              </div>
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

export default memo(RemotionCard);
