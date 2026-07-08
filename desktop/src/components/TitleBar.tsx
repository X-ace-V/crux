import { memo, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import backwardIcon from '../assets/backward.svg';
import forwardIcon from '../assets/forward.svg';
import TabStrip from './tabs/TabStrip';
import useIsMobile from '../hooks/useIsMobile';

const isMac = window.electronAPI?.platform === 'darwin';

const TitleBar = ({ showTabs = true, forceLight = false }: { showTabs?: boolean; forceLight?: boolean }) => {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const handleMinimize = () => window.electronAPI?.minimizeWindow();
  const handleMaximize = () => window.electronAPI?.maximizeWindow();
  const handleClose = () => window.electronAPI?.closeWindow();

  // Update pill — tracks the full electron-updater lifecycle forwarded by the
  // main process. Appears as a passive "Update · N%" chip the moment a new
  // version is detected (update-available), fills in with download progress,
  // and becomes the clickable "Update" button once the installer is on disk
  // (update-downloaded). Click forces quitAndInstall.
  const [update, setUpdate] = useState<
    | { phase: 'downloading'; percent: number }
    | { phase: 'ready' }
    | null
  >(null);
  useEffect(() => {
    const cleanups = [
      window.electronAPI?.onUpdateAvailable?.(() => {
        setUpdate((prev) => (prev?.phase === 'ready' ? prev : { phase: 'downloading', percent: 0 }));
      }),
      window.electronAPI?.onUpdateDownloadProgress?.(({ percent }) => {
        setUpdate((prev) =>
          prev?.phase === 'ready' ? prev : { phase: 'downloading', percent: percent ?? 0 },
        );
      }),
      window.electronAPI?.onUpdateDownloaded?.(() => {
        setUpdate({ phase: 'ready' });
      }),
      // Clear the frozen chip only while still downloading; a ready pill must survive errors.
      window.electronAPI?.onUpdateError?.(() => {
        setUpdate((prev) => (prev?.phase === 'downloading' ? null : prev));
      }),
    ];
    return () => cleanups.forEach((cleanup) => cleanup?.());
  }, []);
  const handleRestartToUpdate = () => window.electronAPI?.restartToUpdate?.();

  // When forceLight is set, lock every theme-driven token to its light variant so
  // the bar matches a page that hardcodes a light bg (e.g. AuthPage) regardless
  // of the user's selected theme.
  const c = forceLight
    ? {
        bar: 'bg-light-bg border-b border-black/6',
        wordmark: 'text-light-text-primary/80',
        navHover: 'hover:bg-black/5',
        iconInvert: 'invert',
        winControls: 'text-light-text-primary',
        winHover: 'hover:bg-black/5',
      }
    : {
        bar: 'bg-light-bg dark:bg-dark-bg border-b border-black/6 dark:border-white/6',
        wordmark: 'text-light-text-primary/80 dark:text-white/80',
        navHover: 'hover:bg-black/5 dark:hover:bg-white/10',
        iconInvert: 'invert dark:invert-0',
        winControls: 'text-light-text-primary dark:text-white',
        winHover: 'hover:bg-black/5 dark:hover:bg-white/10',
      };

  return (
    <div
      className={`titlebar-shell glass-surface h-9 flex items-center select-none relative ${c.bar}`}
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
            className={`${c.wordmark} text-sm font-medium mr-1.5 select-none`}
            style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
          >
            Crux
          </span>
        )}
        <button
          onClick={() => navigate(-1)}
          className={`w-6 h-6 flex items-center justify-center rounded ${c.navHover} transition-colors opacity-50 hover:opacity-100`}
          title="Back"
        >
          <img src={backwardIcon} alt="Back" className={`w-3.5 h-3.5 ${c.iconInvert}`} />
        </button>
        <button
          onClick={() => navigate(1)}
          className={`w-6 h-6 flex items-center justify-center rounded ${c.navHover} transition-colors opacity-50 hover:opacity-100`}
          title="Forward"
        >
          <img src={forwardIcon} alt="Forward" className={`w-3.5 h-3.5 ${c.iconInvert}`} />
        </button>
      </div>

      {/* Tab Strip — hidden on mobile and when outside TabProvider */}
      {showTabs && !isMobile && (
        <div className="flex self-stretch h-full ml-2 min-w-0 overflow-hidden" style={{ maxWidth: 'calc(100% - 280px)' }}>
          <TabStrip />
        </div>
      )}

      {/* Draggable spacer fills remaining width */}
      <div className="flex-1" />

      {/* Update pill. Downloading: passive progress chip so the user knows an
          update is on its way the moment it's detected. Ready: clickable —
          forces quitAndInstall (works even with the app tray-resident). */}
      {update && (
        <div
          className="pr-2 shrink-0"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          {update.phase === 'downloading' ? (
            <span
              className={`px-2.5 h-6 inline-flex items-center text-xs font-medium rounded ${
                forceLight
                  ? 'bg-black/8 text-light-text-primary/70'
                  : 'bg-black/8 text-light-text-primary/70 dark:bg-white/10 dark:text-white/70'
              }`}
              title="A new version of Crux is downloading in the background"
            >
              Update · {Math.floor(update.percent)}%
            </span>
          ) : (
            <button
              onClick={handleRestartToUpdate}
              className="px-2.5 h-6 text-xs font-medium rounded bg-blue-400 hover:bg-blue-300 text-white transition-colors"
              title="Restart Crux to install the latest update"
            >
              Update
            </button>
          )}
        </div>
      )}

      {isMac ? (
        <div className={`pr-4 flex items-center ${c.wordmark} text-sm shrink-0`}>
          Crux
        </div>
      ) : (
        /* Windows/Linux: custom window controls */
        <div
          className={`flex h-full shrink-0 ${c.winControls}`}
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <button
            onClick={handleMinimize}
            className={`w-12 h-full flex items-center justify-center ${c.winHover} transition-colors`}
          >
            <svg width="12" height="12" viewBox="0 0 12 12">
              <rect fill="currentColor" y="5" width="12" height="1" />
            </svg>
          </button>

          <button
            onClick={handleMaximize}
            className={`w-12 h-full flex items-center justify-center ${c.winHover} transition-colors`}
          >
            <svg width="12" height="12" viewBox="0 0 12 12">
              <rect fill="none" stroke="currentColor" x="0.5" y="0.5" width="11" height="11" />
            </svg>
          </button>

          <button
            onClick={handleClose}
            className="w-12 h-full flex items-center justify-center hover:bg-red-500 hover:text-white transition-colors"
          >
            <svg width="12" height="12" viewBox="0 0 12 12">
              <line stroke="currentColor" x1="0" y1="0" x2="12" y2="12" />
              <line stroke="currentColor" x1="12" y1="0" x2="0" y2="12" />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
};

export default memo(TitleBar);
