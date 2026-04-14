import { memo, useState, useCallback, useRef } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import Sidebar from '../components/sidebar/Sidebar';
import { useEnvironment } from '../context/EnvironmentContext';
import { useCowork } from '../context/CoworkContext';
import { useTheme } from '../context/ThemeContext';
import DesktopWhite from '../assets/desktop-white.svg';
import DesktopBlack from '../assets/desktop-black.svg';
import DocsWhite from '../assets/docs-white.svg';
import DocsBlack from '../assets/docs-black.svg';
import OverlayWhite from '../assets/overlay-white.svg';
import OverlayBlack from '../assets/overlay-black.svg';
import LogoWhite from '../assets/logo-white.svg';
import LogoBlack from '../assets/logo-black.svg';
import TitleBar from '../components/TitleBar';
import DropOverlay from '../components/uploads/DropOverlay';
import useIsMobile from '../hooks/useIsMobile';

export interface MainLayoutOutletContext {
  droppedFiles: File[] | null;
  clearDroppedFiles: () => void;
}

const MainLayout = () => {
  const { toggleFiles, toggleDiffs, isOpen, computerTab, setOverlayMode, isSidebarExpanded, setSidebarExpanded } = useEnvironment();
  const { sessionId, fileDiffs, toolEvents, isAgentWorking } = useCowork();
  const { theme } = useTheme();
  const isMobile = useIsMobile();
  const location = useLocation();

  const desktopIcon = theme === 'dark' ? DesktopWhite : DesktopBlack;
  const docsIcon = theme === 'dark' ? DocsWhite : DocsBlack;
  const overlayIcon = theme === 'dark' ? OverlayWhite : OverlayBlack;
  const logoIcon = theme === 'dark' ? LogoWhite : LogoBlack;
  const hasFiles = fileDiffs.length > 0 || toolEvents.some(e => e.displayType === 'file' || e.displayType === 'diff');
  const hasDiffs = fileDiffs.length > 0;
  const isSettingsPage = location.pathname.startsWith('/settings');

  // App-wide drag-and-drop: blur covers the whole app; drops only register on chat routes.
  const [isDragging, setIsDragging] = useState(false);
  const [droppedFiles, setDroppedFiles] = useState<File[] | null>(null);
  const dragCounter = useRef(0);
  const dropEnabled = !isSettingsPage;

  const handleDragEnter = useCallback((e: React.DragEvent) => {
    if (!dropEnabled) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounter.current++;
    if (e.dataTransfer.types.includes('Files')) {
      setIsDragging(true);
    }
  }, [dropEnabled]);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    if (!dropEnabled) return;
    e.preventDefault();
    e.stopPropagation();
  }, [dropEnabled]);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    if (!dropEnabled) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounter.current--;
    if (dragCounter.current === 0) {
      setIsDragging(false);
    }
  }, [dropEnabled]);

  const handleDrop = useCallback((e: React.DragEvent) => {
    if (!dropEnabled) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounter.current = 0;
    setIsDragging(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) {
      setDroppedFiles(files);
    }
  }, [dropEnabled]);

  const clearDroppedFiles = useCallback(() => setDroppedFiles(null), []);

  const outletContext: MainLayoutOutletContext = { droppedFiles, clearDroppedFiles };

  return (
    <div
      className="flex flex-col h-screen overflow-hidden bg-light-bg dark:bg-dark-bg"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >

      <TitleBar />

      <div className="flex w-full h-screen bg-light-bg dark:bg-dark-bg transition-colors duration-200 overflow-hidden">

        <Sidebar />

        <main className="flex-1 h-full relative flex flex-col min-w-0">

          {isMobile && (
            <div className="absolute top-2.5 left-4 z-50">
              <button
                onClick={() => setSidebarExpanded(!isSidebarExpanded)}
                className="w-5 h-5 flex items-center justify-center cursor-pointer opacity-60 hover:opacity-100 transition-opacity duration-200"
              >
                <img src={logoIcon} alt="Menu" className="w-5 h-7" />
              </button>
            </div>
          )}

          {/* TOP RIGHT CONTROLS */}
          <div className="absolute top-2.5 right-5 z-50 flex items-center gap-4">

            {/* Overlay Mode Toggle — hide on mobile, settings, and when side panels are open. Disabled while agent works. */}
            {!isSettingsPage && !isOpen && !isMobile && (
              <button
                onClick={() => { if (!isAgentWorking) setOverlayMode(true, { sessionId }); }}
                disabled={isAgentWorking}
                className={`w-5 h-5 flex items-center justify-center transition-all duration-200 ${
                  isAgentWorking
                    ? 'opacity-25 cursor-not-allowed'
                    : 'opacity-40 hover:opacity-100 cursor-pointer'
                }`}
                title={isAgentWorking ? 'Wait for the agent to finish before switching modes' : 'Overlay mode (Ctrl+Shift+Space)'}
              >
                <img src={overlayIcon} alt="Overlay" className="w-full h-full" />
              </button>
            )}

            {/* File Toggle Button — opens file tree panel, only when files exist */}
            {!isSettingsPage && hasFiles && !(isOpen && computerTab === 'diffs') && (
              <button
                onClick={toggleFiles}
                className={`
                    w-5 h-5 flex items-center justify-center cursor-pointer transition-all duration-200
                    ${isOpen && computerTab === 'files' ? 'opacity-100 hover:opacity-60' : 'opacity-40 hover:opacity-100'}
                `}
              >
                <img src={docsIcon} alt="Toggle Files" className="w-full h-full" />
              </button>
            )}

            {/* Diff Toggle Button — opens diff panel (computer icon), only when diffs exist */}
            {!isSettingsPage && hasDiffs && !(isOpen && computerTab === 'files') && (
              <button
                onClick={toggleDiffs}
                className={`
                    w-5 h-5 flex items-center justify-center cursor-pointer transition-all duration-200
                    ${isOpen && computerTab === 'diffs' ? 'opacity-100 hover:opacity-60' : 'opacity-40 hover:opacity-100'}
                `}
              >
                <img src={desktopIcon} alt="Toggle Diffs" className="w-full h-full" />
              </button>
            )}
          </div>

          <Outlet context={outletContext} />

        </main>
      </div>

      <DropOverlay visible={isDragging} />
    </div>
  );
};

export default memo(MainLayout);
