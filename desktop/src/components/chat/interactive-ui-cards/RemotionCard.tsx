import { useState, useEffect, useMemo, useRef, memo } from 'react';
import { useTheme } from '../../../context/ThemeContext';
import api from '../../../api/axiosClient';
import { extractErrorMessage } from '../../../utils/errors';
import RemotionIcon from '../../../assets/remotion.png';
import ExpandWhite from '../../../assets/expand-white.svg';
import ShrinkWhite from '../../../assets/shrink-white.svg';
import { ExpandedOverlay } from './shared';
import { useRemotionGroup } from './RemotionGroupContext';
import type { McpAppCardProps } from './shared';

const RemotionCard = ({ app }: McpAppCardProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const group = useRemotionGroup();
  const [expanded, setExpanded] = useState(false);

  // Cache the compiled player markup returned by the backend.
  const [playerHtml, setPlayerHtml] = useState<string | null>(null);
  const [compileLoading, setCompileLoading] = useState(false);
  // 'compile' = backend esbuild failure; 'runtime' = error reported by the player iframe.
  const [playerError, setPlayerError] = useState<{ stage: 'compile' | 'runtime'; message: string } | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const sourceCode = app.sourceCode || '';
  const renderStatus = app.renderStatus || 'pending';
  const hasFiles = !!(app.files && Object.keys(app.files).length > 0);
  const hasSource = sourceCode.length > 0 || hasFiles;
  // The remote tool may report an error (e.g. it rejected the agent's entry path)
  // even though the code it was given is perfectly compilable. Our local compiler
  // is authoritative for the preview: whenever we have source, compile it and let
  // the result decide. `renderFailed` is only used to show the remote error text
  // when there is NO local source to fall back to.
  const renderFailed = renderStatus === 'error';

  // Include render metadata so dimension or timing changes trigger a fresh compile.
  const compilationKey = useMemo(() => {
    const src = hasFiles ? JSON.stringify(app.files) : sourceCode;
    return `${src}::${app.durationInFrames || 0}::${app.fps || 0}`;
  }, [app.files, sourceCode, hasFiles, app.durationInFrames, app.fps]);

  // Compile through the backend whenever the visible player inputs change.
  useEffect(() => {
    if (!hasSource) {
      setPlayerHtml(null);
      setCompileLoading(false);
      setPlayerError(null);
      return;
    }

    setPlayerHtml(null);
    setCompileLoading(true);
    setPlayerError(null);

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
        setPlayerError({ stage: 'compile', message: extractErrorMessage(err, 'Compilation failed') });
        setCompileLoading(false);
      });

    return () => controller.abort();
  }, [compilationKey, retryKey]);

  // The player iframe postMessages every failure (runtime errors, package load
  // failures, composition crashes) — replace the player with an error state
  // instead of leaving a broken video with a warning overlay.
  useEffect(() => {
    const handlePlayerMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      if (event.data?.type !== 'remotion-player-error') return;
      console.error('[Remotion] Player runtime error:', event.data.message);
      setPlayerHtml(null);
      setPlayerError({
        stage: 'runtime',
        message: typeof event.data.message === 'string' ? event.data.message : 'Video failed to render',
      });
    };
    window.addEventListener('message', handlePlayerMessage);
    return () => window.removeEventListener('message', handlePlayerMessage);
  }, []);

  useEffect(() => {
    if (!expanded) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [expanded]);

  // Report this card's outcome to the per-message group so a failed/empty card
  // can be hidden when a sibling video rendered. A card is "failed" when it ends
  // in a compile/runtime error or has no usable source; "success" when a player
  // is mounted. While compiling we report nothing (status stays pending).
  const cardFailed = !!playerError || !hasSource;
  useEffect(() => {
    if (!group) return;
    if (playerHtml) group.report(app.id, 'success');
    else if (cardFailed) group.report(app.id, 'error');
  }, [group, app.id, playerHtml, cardFailed]);
  useEffect(() => () => { group?.clear(app.id); }, [group, app.id]);

  const handleRetryCompile = () => {
    setRetryKey((k) => k + 1);
  };

  // A genuinely-failed card disappears once a sibling in the same message has a
  // working video — so the user sees only the real video(s), not the agent's
  // junk/broken create_video attempts. If every sibling failed, none succeeded,
  // so the error still shows.
  if (cardFailed && group?.hasOtherSuccess(app.id)) return null;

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
        <div className="relative w-full h-full">
          {compileLoading && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 z-10">
              <div className="w-6 h-6 border-2 border-[#0B84F3] border-t-transparent rounded-full animate-spin" />
              <span className={`text-xs font-family-satoshi ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
                Compiling Remotion code...
              </span>
            </div>
          )}
          {playerError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 z-10">
              <img src={RemotionIcon} alt="Remotion" className="w-12 h-12 opacity-50 rounded-lg" />
              <span className={`text-sm font-family-satoshi ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
                {playerError.stage === 'compile' ? 'Compilation failed' : 'Video failed to render'}
              </span>
              <span className={`text-xs font-family-satoshi max-w-xs text-center ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>
                {playerError.message}
              </span>
              <button
                onClick={handleRetryCompile}
                className={`text-xs px-3 py-1.5 rounded-lg cursor-pointer ${isDark ? 'bg-white/10 text-gray-300 hover:bg-white/15' : 'bg-black/5 text-gray-600 hover:bg-black/10'}`}
              >
                Retry
              </button>
            </div>
          )}
          {!hasSource && !compileLoading && !playerError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
              <img src={RemotionIcon} alt="Remotion" className="w-12 h-12 opacity-50 rounded-lg" />
              <span className={`text-sm font-family-satoshi ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
                {renderFailed ? 'Video creation failed' : 'No source code available'}
              </span>
              {renderFailed && app.textContent && (
                <span className={`text-xs font-family-satoshi max-w-xs text-center ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>
                  {app.textContent.slice(0, 200)}
                </span>
              )}
            </div>
          )}
          {playerHtml && (
            <iframe
              ref={iframeRef}
              srcDoc={playerHtml}
              // No allow-same-origin: generated code must not reach window.parent.electronAPI.
              sandbox="allow-scripts"
              className="w-full h-full border-0"
              title="Remotion Player"
              style={{ backgroundColor: '#0a0a0a' }}
            />
          )}

          {hasSource && (
            <div className="absolute top-2.5 right-2.5 z-20 flex items-center gap-1.5 opacity-0 group-hover:opacity-100 transition-opacity">
              <button
                onClick={(e) => { e.stopPropagation(); setExpanded((v) => !v); }}
                className="w-8 h-8 flex items-center justify-center rounded-full bg-black/50 cursor-pointer hover:bg-black/70"
                title={expanded ? 'Collapse' : 'Expand'}
              >
                <img src={expanded ? ShrinkWhite : ExpandWhite} alt="" className="w-3.5 h-3.5 select-none" draggable={false} />
              </button>
            </div>
          )}
        </div>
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
