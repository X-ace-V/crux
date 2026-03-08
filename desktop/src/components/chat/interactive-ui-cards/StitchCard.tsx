import { useState, useEffect } from 'react';
import { useTheme } from '../../../context/ThemeContext';
import StitchIcon from '../../../assets/stitch.svg';
import ExpandWhite from '../../../assets/expand-white.svg';
import ExpandBlack from '../../../assets/expand-black.svg';
import { openExternalUrl } from '../../../utils/openExternal';
import { ExpandedOverlay, useZoom, ZoomControls } from './shared';
import type { McpAppCardProps } from './shared';

// ─── Stitch helpers ─────────────────────────────────────────────────────────

/** Extract imageUrl from a screen object — handles both normalized and raw API shapes */
const getScreenImageUrl = (screen: any): string => {
  if (!screen) return '';
  return screen.imageUrl || screen.screenshot?.downloadUrl || screen.thumbnailScreenshot?.downloadUrl || '';
};

/** Proxy Google image URLs through backend to attach auth headers */
const proxyImageUrl = (url: string): string => {
  if (!url) return '';
  // Only proxy Google-hosted URLs that likely need auth
  if (url.includes('googleapis.com') || url.includes('googleusercontent.com')) {
    return `http://localhost:3000/api/mcp/image-proxy?url=${encodeURIComponent(url)}`;
  }
  return url;
};

type StitchTab = 'preview' | 'code' | 'image';

const StitchCard = ({ app }: McpAppCardProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const expandIcon = isDark ? ExpandWhite : ExpandBlack;
  const [expanded, setExpanded] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [imgErrors, setImgErrors] = useState<Set<number>>(new Set());
  const [activeTab, setActiveTab] = useState<StitchTab>('preview');
  const [fetchedCode, setFetchedCode] = useState<string | null>(null);
  const [codeLoading, setCodeLoading] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [codeCopied, setCodeCopied] = useState(false);
  const { zoom, imgStyle, containerProps, zoomIn, zoomOut, resetZoom } = useZoom();

  useEffect(() => {
    if (!expanded) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [expanded]);

  const screens = app.screens || [];
  const selected = screens[selectedIndex] || screens[0];
  const selectedImageUrl = proxyImageUrl(getScreenImageUrl(selected) || app.imageUrl || '');
  const hasScreens = screens.length > 0 && screens.some((s) => getScreenImageUrl(s));

  // Determine code URL for the selected screen
  const codeUrl = selected?.codeUrl || app.code || '';
  const isCodeUrl = codeUrl.startsWith('http');
  const hasCode = isCodeUrl || (!!codeUrl && codeUrl.length > 10); // Only show code tab if there's a real URL or inline code

  // Fetch HTML code when preview/code tab is active and we have a URL to fetch
  useEffect(() => {
    if ((activeTab === 'preview' || activeTab === 'code') && isCodeUrl && !fetchedCode && !codeLoading && !codeError) {
      setCodeLoading(true);
      const proxyUrl = proxyImageUrl(codeUrl);
      console.log('[STITCH] Fetching code from:', proxyUrl);
      fetch(proxyUrl, { credentials: 'include' })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.text();
        })
        .then((html) => {
          setFetchedCode(html);
          setCodeLoading(false);
        })
        .catch((err) => {
          console.error('[STITCH] Code fetch failed:', err);
          setCodeError(err.message || 'Failed to load code');
          setCodeLoading(false);
        });
    }
  }, [activeTab, codeUrl, isCodeUrl, fetchedCode, codeLoading, codeError]);

  // Reset fetched code when selected screen changes
  useEffect(() => {
    setFetchedCode(null);
    setCodeError(null);
    setCodeLoading(false);
  }, [selectedIndex]);

  // Resolved HTML code: fetched from URL or inline content
  const htmlCode = isCodeUrl ? fetchedCode : (codeUrl || null);

  const handleImgError = (index: number) => {
    setImgErrors((prev) => new Set(prev).add(index));
  };

  const handleCopyCode = () => {
    if (htmlCode) {
      navigator.clipboard.writeText(htmlCode).then(() => {
        setCodeCopied(true);
        setTimeout(() => setCodeCopied(false), 2000);
      });
    }
  };

  const handleOpenInStitch = () => {
    const url = app.projectUrl || 'https://stitch.withgoogle.com';
    openExternalUrl(url);
  };

  // Tab button component
  const TabButton = ({ tab, label }: { tab: StitchTab; label: string }) => (
    <button
      onClick={() => setActiveTab(tab)}
      className={`px-2.5 py-1 text-xs font-medium font-family-satoshi rounded-md transition-all cursor-pointer ${
        activeTab === tab
          ? (isDark ? 'bg-[#ffb4f6]/20 text-[#ffb4f6]' : 'bg-[#ffb4f6]/20 text-[#c040a0]')
          : (isDark ? 'text-gray-400 hover:text-gray-200 hover:bg-white/5' : 'text-gray-500 hover:text-gray-700 hover:bg-black/5')
      }`}
    >
      {label}
    </button>
  );

  // Loading spinner
  const LoadingSpinner = () => (
    <div className="flex flex-col items-center justify-center gap-3 h-full">
      <div className="w-6 h-6 border-2 border-[#ffb4f6] border-t-transparent rounded-full animate-spin" />
      <span className={`text-xs font-family-satoshi ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
        Loading code...
      </span>
    </div>
  );

  // Preview tab content — live HTML in sandboxed iframe, falls back to image
  const PreviewContent = () => {
    if (codeLoading) return <LoadingSpinner />;
    if (codeError || !htmlCode) {
      // Fallback to screenshot if code not available or failed to load
      return <ImageContent />;
    }
    return (
      <iframe
        srcDoc={htmlCode}
        sandbox="allow-scripts allow-same-origin"
        className="w-full h-full rounded-lg border-0"
        title="Stitch Live Preview"
        style={{ backgroundColor: '#fff' }}
      />
    );
  };

  // Code tab content — syntax display with copy button
  const CodeContent = () => {
    if (codeLoading) return <LoadingSpinner />;
    if (codeError) {
      return (
        <div className="flex flex-col items-center justify-center gap-2 h-full">
          <span className={`text-xs font-family-satoshi ${isDark ? 'text-red-400' : 'text-red-500'}`}>
            Failed to load code: {codeError}
          </span>
          <button
            onClick={() => { setFetchedCode(null); setCodeError(null); }}
            className={`text-xs px-2 py-1 rounded cursor-pointer ${isDark ? 'bg-white/10 text-gray-300' : 'bg-black/5 text-gray-600'}`}
          >
            Retry
          </button>
        </div>
      );
    }
    if (!htmlCode) {
      return (
        <div className="flex items-center justify-center h-full">
          <span className={`text-sm font-family-satoshi ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>
            No code available for this screen
          </span>
        </div>
      );
    }
    return (
      <div className="relative h-full flex flex-col">
        {/* Copy button */}
        <div className="flex items-center justify-between px-3 py-1.5 shrink-0" style={{ borderBottom: isDark ? '1px solid #333' : '1px solid #e0e0e0' }}>
          <span className={`text-xs font-family-satoshi ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
            HTML • {(htmlCode.length / 1024).toFixed(1)} KB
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
        {/* Code block */}
        <pre
          className={`flex-1 overflow-auto p-3 text-xs font-mono leading-relaxed ${
            isDark ? 'text-gray-300' : 'text-gray-700'
          }`}
          style={{ scrollbarWidth: 'thin', tabSize: 2 }}
        >
          <code>{htmlCode}</code>
        </pre>
      </div>
    );
  };

  // Image tab content (screenshot) with zoom
  const ImageContent = () => (
    <div
      className="flex-1 relative flex items-center justify-center p-4 min-w-0 h-full overflow-hidden"
      {...containerProps}
    >
      <ZoomControls zoom={zoom} zoomIn={zoomIn} zoomOut={zoomOut} resetZoom={resetZoom} isDark={isDark} />

      {hasScreens && selectedImageUrl && !imgErrors.has(selectedIndex) ? (
        <img
          src={selectedImageUrl}
          alt={selected?.name || 'Stitch Design'}
          style={imgStyle}
          draggable={false}
          onError={() => handleImgError(selectedIndex)}
        />
      ) : app.imageUrl && !imgErrors.has(-1) ? (
        <img
          src={proxyImageUrl(app.imageUrl)}
          alt="Stitch Design"
          style={imgStyle}
          draggable={false}
          onError={() => handleImgError(-1)}
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-3 text-gray-400">
          <div className="w-12 h-12 rounded-lg flex items-center justify-center" style={{ backgroundColor: '#ffb4f6' }}>
            <img src={StitchIcon} alt="Stitch" className="w-8 h-8 opacity-70" />
          </div>
          <span className="text-sm font-family-satoshi">Preview unavailable</span>
        </div>
      )}
    </div>
  );

  const cardContent = (
    <div
      className={`rounded-xl overflow-hidden border ${
        isDark ? 'border-[#333]' : 'border-[#e0e0e0]'
      }`}
      style={{ width: '100%' }}
    >
      {/* Header with tabs */}
      <div
        className="flex items-center justify-between px-3 py-2"
        style={{ backgroundColor: isDark ? '#212121' : '#ffffff' }}
      >
        <div className="flex items-center gap-2">
          <div className="w-5 h-5 rounded flex items-center justify-center" style={{ backgroundColor: '#ffb4f6' }}>
            <img src={StitchIcon} alt="Stitch" className="w-3.5 h-3.5" />
          </div>
          <span
            className={`text-sm font-medium font-family-satoshi ${
              isDark ? 'text-white' : 'text-light-text-primary'
            }`}
          >
            Stitch
          </span>
        </div>

        {/* Tabs + expand */}
        <div className="flex items-center gap-1">
          <div className={`flex items-center gap-0.5 rounded-lg px-1 py-0.5 ${isDark ? 'bg-white/5' : 'bg-black/5'}`}>
            <TabButton tab="preview" label="Preview" />
            {hasCode && <TabButton tab="code" label="Code" />}
            <TabButton tab="image" label="Image" />
          </div>

          <button
            onClick={() => setExpanded(!expanded)}
            className="p-1 rounded hover:bg-white/10 transition-colors cursor-pointer ml-1"
            title={expanded ? 'Collapse' : 'Expand'}
          >
            <img src={expandIcon} alt="Expand" className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Body: sidebar thumbnails + main content area */}
      <div
        className={`flex ${isDark ? 'bg-[#1a1a1a]' : 'bg-[#f5f5f5]'}`}
        style={{ height: expanded ? '75vh' : '350px' }}
      >
        {/* Sidebar — vertical thumbnail list (only if multiple screens) */}
        {screens.length > 1 && (
          <div
            className="flex flex-col gap-2 p-2 overflow-y-auto overflow-x-hidden shrink-0"
            style={{ width: '90px', scrollbarWidth: 'thin', borderRight: isDark ? '1px solid #333' : '1px solid #e0e0e0' }}
          >
            {screens.map((s, i) => (
              <button
                key={s.id || i}
                onClick={() => setSelectedIndex(i)}
                className={`rounded-lg overflow-hidden border-2 transition-all cursor-pointer shrink-0 ${
                  i === selectedIndex
                    ? 'border-[#ffb4f6]'
                    : (isDark ? 'border-[#444] hover:border-[#666]' : 'border-[#ddd] hover:border-[#aaa]')
                }`}
                style={{ width: '74px', height: '56px' }}
                title={s.name || `Screen ${i + 1}`}
              >
                {getScreenImageUrl(s) && !imgErrors.has(i) ? (
                  <img
                    src={proxyImageUrl(getScreenImageUrl(s))}
                    alt={s.name || `Screen ${i + 1}`}
                    className="w-full h-full object-cover"
                    onError={() => handleImgError(i)}
                  />
                ) : (
                  <div className={`w-full h-full flex items-center justify-center text-xs ${
                    isDark ? 'bg-[#2a2a2a] text-gray-500' : 'bg-[#eee] text-gray-400'
                  }`}>
                    {i + 1}
                  </div>
                )}
              </button>
            ))}
          </div>
        )}

        {/* Main content area — changes based on active tab */}
        <div className="flex-1 relative min-w-0 flex flex-col">
          <div className="flex-1 overflow-hidden">
            {activeTab === 'preview' && <PreviewContent />}
            {activeTab === 'code' && <CodeContent />}
            {activeTab === 'image' && <ImageContent />}
          </div>

          {/* Bottom bar: screen name + action buttons */}
          <div
            className={`flex items-center justify-between px-3 py-2 shrink-0 ${
              isDark ? 'border-t border-[#333]' : 'border-t border-[#e0e0e0]'
            }`}
          >
            {/* Screen name */}
            <span className={`text-xs font-family-satoshi truncate ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
              {selected?.name || 'Design Preview'}
            </span>

            {/* Action buttons */}
            <div className="flex items-center gap-2 shrink-0">
              {htmlCode && activeTab !== 'code' && (
                <button
                  onClick={handleCopyCode}
                  className={`flex items-center gap-1 px-2 py-1 rounded text-xs font-family-satoshi cursor-pointer transition-all ${
                    codeCopied
                      ? 'bg-green-500/20 text-green-400'
                      : isDark ? 'bg-white/10 text-gray-300 hover:bg-white/15' : 'bg-black/5 text-gray-600 hover:bg-black/10'
                  }`}
                >
                  {codeCopied ? 'Copied!' : 'Copy Code'}
                </button>
              )}
              <button
                onClick={handleOpenInStitch}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium font-family-satoshi cursor-pointer transition-all ${
                  isDark
                    ? 'bg-[#ffb4f6]/15 text-[#ffb4f6] hover:bg-[#ffb4f6]/25'
                    : 'bg-[#ffb4f6]/15 text-[#c040a0] hover:bg-[#ffb4f6]/25'
                }`}
              >
                <div className="w-3.5 h-3.5 rounded flex items-center justify-center" style={{ backgroundColor: '#ffb4f6' }}>
                  <img src={StitchIcon} alt="" className="w-2.5 h-2.5" />
                </div>
                Open in Stitch
              </button>
            </div>
          </div>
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

export default StitchCard;
