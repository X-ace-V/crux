import { memo } from 'react';
import { useNavigate } from 'react-router-dom';
import backwardIcon from '../assets/backward.svg';
import forwardIcon from '../assets/forward.svg';
import TabStrip from './tabs/TabStrip';
import useIsMobile from '../hooks/useIsMobile';

const isMac = window.electronAPI?.platform === 'darwin';

const TitleBar = ({ showTabs = true }: { showTabs?: boolean }) => {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const handleMinimize = () => window.electronAPI?.minimizeWindow();
  const handleMaximize = () => window.electronAPI?.maximizeWindow();
  const handleClose = () => window.electronAPI?.closeWindow();

  return (
    <div
      className="h-9 flex items-center select-none relative backdrop-blur-xl bg-[#1a1a1a]/80 border-b border-white/6"
      style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
    >
      {/* Left: navigation buttons (always) + Crux wordmark (desktop only) */}
      <div
        className="flex items-center gap-1.5 shrink-0"
        style={{
          WebkitAppRegion: 'no-drag',
          paddingLeft: isMac ? 78 : 16,
        } as React.CSSProperties}
      >
        {!isMac && !isMobile && (
          <span
            className="text-white/80 text-sm font-medium mr-1.5 select-none"
            style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
          >
            Crux
          </span>
        )}
        <button
          onClick={() => navigate(-1)}
          className="w-6 h-6 flex items-center justify-center rounded hover:bg-white/10 transition-colors opacity-50 hover:opacity-100"
          title="Back"
        >
          <img src={backwardIcon} alt="Back" className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => navigate(1)}
          className="w-6 h-6 flex items-center justify-center rounded hover:bg-white/10 transition-colors opacity-50 hover:opacity-100"
          title="Forward"
        >
          <img src={forwardIcon} alt="Forward" className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Tab Strip — hidden on mobile and when outside TabProvider */}
      {showTabs && !isMobile && (
        <div className="flex items-center ml-2 min-w-0 overflow-hidden" style={{ maxWidth: 'calc(100% - 280px)' }}>
          <TabStrip />
        </div>
      )}

      {/* Draggable spacer fills remaining width */}
      <div className="flex-1" />

      {isMac ? (
        <div className="pr-4 flex items-center text-white/80 text-sm shrink-0">
          Crux
        </div>
      ) : (
        /* Windows/Linux: custom window controls */
        <div
          className="flex h-full shrink-0"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <button
            onClick={handleMinimize}
            className="w-12 h-full flex items-center justify-center hover:bg-white/10 transition-colors"
          >
            <svg width="12" height="12" viewBox="0 0 12 12">
              <rect fill="#ffffff" y="5" width="12" height="1" />
            </svg>
          </button>

          <button
            onClick={handleMaximize}
            className="w-12 h-full flex items-center justify-center hover:bg-white/10 transition-colors"
          >
            <svg width="12" height="12" viewBox="0 0 12 12">
              <rect fill="none" stroke="#ffffff" x="0.5" y="0.5" width="11" height="11" />
            </svg>
          </button>

          <button
            onClick={handleClose}
            className="w-12 h-full flex items-center justify-center hover:bg-red-500 transition-colors"
          >
            <svg width="12" height="12" viewBox="0 0 12 12">
              <line stroke="#ffffff" x1="0" y1="0" x2="12" y2="12" />
              <line stroke="#ffffff" x1="12" y1="0" x2="0" y2="12" />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
};

export default memo(TitleBar);
