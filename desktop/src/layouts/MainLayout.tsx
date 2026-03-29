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
import useIsMobile from '../hooks/useIsMobile';

const MainLayout = () => {
  const { toggleFiles, toggleLogs, isOpen, computerTab, setOverlayMode, isSidebarExpanded, setSidebarExpanded } = useEnvironment();
  const { sessionId, fileDiffs, toolEvents } = useCowork();
  const { theme } = useTheme();
  const isMobile = useIsMobile();
  const location = useLocation();

  const desktopIcon = theme === 'dark' ? DesktopWhite : DesktopBlack;
  const docsIcon = theme === 'dark' ? DocsWhite : DocsBlack;
  const overlayIcon = theme === 'dark' ? OverlayWhite : OverlayBlack;
  const logoIcon = theme === 'dark' ? LogoWhite : LogoBlack;
  const hasFiles = fileDiffs.length > 0 || toolEvents.some(e => e.displayType === 'file' || e.displayType === 'diff');
  const hasLogs = toolEvents.length > 0;
  const isSettingsPage = location.pathname.startsWith('/settings');

  return (
    <div className="flex flex-col h-screen overflow-hidden bg-light-bg dark:bg-dark-bg">

      {/* Custom Title Bar */}
      <TitleBar />

      <div className="flex w-full h-screen bg-light-bg dark:bg-dark-bg transition-colors duration-200 overflow-hidden">

        {/* Left Sidebar */}
        <Sidebar />

        <main className="flex-1 h-full relative flex flex-col min-w-0">

          {/* MOBILE: Sidebar toggle (top-left) */}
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

            {/* Overlay Mode Toggle — hide on mobile, settings, and when side panels are open */}
            {!isSettingsPage && !isOpen && !isMobile && (
              <button
                onClick={() => setOverlayMode(true, { sessionId })}
                className="w-5 h-5 flex items-center justify-center cursor-pointer opacity-40 hover:opacity-100 transition-all duration-200"
                title="Overlay mode (Ctrl+Shift+Space)"
              >
                <img src={overlayIcon} alt="Overlay" className="w-full h-full" />
              </button>
            )}

            {/* File Toggle Button — opens files panel, only when files exist */}
            {!isSettingsPage && hasFiles && !(isOpen && computerTab === 'logs') && (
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

            {/* Desktop Toggle Button — opens logs panel, only when logs exist */}
            {!isSettingsPage && hasLogs && !(isOpen && computerTab === 'files') && (
              <button
                onClick={toggleLogs}
                className={`
                    w-5 h-5 flex items-center justify-center cursor-pointer transition-all duration-200
                    ${isOpen && computerTab === 'logs' ? 'opacity-100 hover:opacity-60' : 'opacity-40 hover:opacity-100'}
                `}
              >
                <img src={desktopIcon} alt="Toggle Logs" className="w-full h-full" />
              </button>
            )}
          </div>

          {/* This is where pages (Chat, Search) will be injected */}
          <Outlet />

        </main>
      </div>
    </div>
  );
};

export default MainLayout;
