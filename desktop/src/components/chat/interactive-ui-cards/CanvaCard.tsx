import { useState, useEffect } from 'react';
import { useTheme } from '../../../context/ThemeContext';
import CanvaIcon from '../../../assets/canva.svg';
import ExpandWhite from '../../../assets/expand-white.svg';
import ExpandBlack from '../../../assets/expand-black.svg';
import { openExternalUrl } from '../../../utils/openExternal';
import { ExpandedOverlay, useZoom, ZoomControls } from './shared';
import type { McpAppCardProps } from './shared';

const CanvaCard = ({ app }: McpAppCardProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const expandIcon = isDark ? ExpandWhite : ExpandBlack;

  const candidates = app.candidates;
  const hasCandidates = candidates && candidates.length > 0;

  // For single-design responses (get-design, create-design)
  const singleDesign = !hasCandidates && (app.thumbnailUrl || app.editUrl || app.viewUrl)
    ? { candidateId: app.designId || '', url: app.editUrl || app.viewUrl || '', thumbnailUrl: app.thumbnailUrl || '' }
    : null;

  const allDesigns = hasCandidates ? candidates : (singleDesign ? [singleDesign] : []);

  const [selectedIndex, setSelectedIndex] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [imgErrors, setImgErrors] = useState<Set<number>>(new Set());
  const { zoom, imgStyle, containerProps, zoomIn, zoomOut, resetZoom } = useZoom();

  const selected = allDesigns[selectedIndex] || allDesigns[0];

  useEffect(() => {
    if (!expanded) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [expanded]);

  const handleImgError = (index: number) => {
    setImgErrors((prev) => new Set(prev).add(index));
  };

  const handleEditInCanva = () => {
    if (selected?.url) openExternalUrl(selected.url);
  };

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
          <img src={CanvaIcon} alt="Canva" className="w-5 h-5" />
          <span
            className={`text-sm font-medium font-family-satoshi ${
              isDark ? 'text-white' : 'text-light-text-primary'
            }`}
          >
            Canva
          </span>
        </div>

        <button
          onClick={() => setExpanded(!expanded)}
          className="p-1 rounded hover:bg-white/10 transition-colors cursor-pointer"
          title={expanded ? 'Collapse' : 'Expand'}
        >
          <img src={expandIcon} alt="Expand" className="w-4 h-4" />
        </button>
      </div>

      {/* Body: sidebar thumbnails + large preview */}
      <div
        className={`flex ${isDark ? 'bg-[#1a1a1a]' : 'bg-[#f5f5f5]'}`}
        style={{ height: expanded ? '75vh' : '320px' }}
      >
        {/* Sidebar — vertical thumbnail list (only if multiple designs) */}
        {allDesigns.length > 1 && (
          <div
            className="flex flex-col gap-2 p-2 overflow-y-auto overflow-x-hidden shrink-0"
            style={{ width: '90px', scrollbarWidth: 'thin' }}
          >
            {allDesigns.map((d, i) => (
              <button
                key={d.candidateId || i}
                onClick={() => setSelectedIndex(i)}
                className={`rounded-lg overflow-hidden border-2 transition-all cursor-pointer shrink-0 ${
                  i === selectedIndex
                    ? (isDark ? 'border-white' : 'border-black')
                    : (isDark ? 'border-[#444] hover:border-[#666]' : 'border-[#ddd] hover:border-[#aaa]')
                }`}
                style={{ width: '74px', height: '56px' }}
              >
                {d.thumbnailUrl && !imgErrors.has(i) ? (
                  <img
                    src={d.thumbnailUrl}
                    alt={`Design ${i + 1}`}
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

        {/* Main preview area with zoom */}
        <div
          className="flex-1 relative flex items-center justify-center p-4 min-w-0 overflow-hidden"
          {...containerProps}
        >
          <ZoomControls zoom={zoom} zoomIn={zoomIn} zoomOut={zoomOut} resetZoom={resetZoom} isDark={isDark} />

          {selected?.thumbnailUrl && !imgErrors.has(selectedIndex) ? (
            <img
              src={selected.thumbnailUrl}
              alt="Canva Design"
              style={imgStyle}
              draggable={false}
              onError={() => handleImgError(selectedIndex)}
            />
          ) : (
            <div className="flex flex-col items-center justify-center gap-3 text-gray-400">
              <img src={CanvaIcon} alt="Canva" className="w-12 h-12 opacity-50" />
              <span className="text-sm font-family-satoshi">Preview unavailable</span>
            </div>
          )}

          {/* "Edit in Canva" button — bottom right */}
          {selected?.url && (
            <button
              onClick={handleEditInCanva}
              className={`absolute bottom-4 right-4 flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium font-family-satoshi
                shadow-md transition-all cursor-pointer z-10
                ${isDark
                  ? 'bg-dark-input text-white border border-[#444] hover:bg-[#333]'
                  : 'bg-white text-light-text-primary border border-[#e0e0e0] hover:bg-gray-50'
                }`}
            >
              <img src={CanvaIcon} alt="" className="w-4 h-4" />
              Edit in Canva
            </button>
          )}
        </div>
      </div>
    </div>
  );

  // Expanded: render as fixed overlay
  if (expanded) {
    return (
      <ExpandedOverlay onClose={() => setExpanded(false)}>
        {cardContent}
      </ExpandedOverlay>
    );
  }

  return cardContent;
};

export default CanvaCard;
