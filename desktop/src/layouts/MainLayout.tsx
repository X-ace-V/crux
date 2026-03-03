import { Outlet } from 'react-router-dom';
import Sidebar from '../components/sidebar/Sidebar';
import ThemeToggle from '../components/ThemeToggle';
import { useEnvironment } from '../context/EnvironmentContext';
import { useTheme } from '../context/ThemeContext';
import DesktopWhite from '../assets/desktop-white.svg';
import DesktopBlack from '../assets/desktop-black.svg';
import OverlayWhite from '../assets/overlay-white.svg';
import OverlayBlack from '../assets/overlay-black.svg';
import TitleBar from '../components/TitleBar';
import WindowResizeHandles from '../components/WindowResizeHandles';

const MainLayout = () => {
  const { toggleEnvironment, isOpen, panelView, setOverlayMode } = useEnvironment();
  const { theme } = useTheme();

  const desktopIcon = theme === 'dark' ? DesktopWhite : DesktopBlack;
  const overlayIcon = theme === 'dark' ? OverlayWhite : OverlayBlack;
  const showDesktopToggle = !(isOpen && (panelView === 'thoughts' || panelView === 'citations'));

  return (
    <div className="flex flex-col h-screen overflow-hidden rounded-lg bg-light-bg dark:bg-dark-bg">

      {/* Custom resize handles (transparent windows lose native resize on Windows) */}
      <WindowResizeHandles />

      {/* Custom Title Bar */}
      <TitleBar />

      <div className="flex w-full h-screen bg-light-bg dark:bg-dark-bg transition-colors duration-200 overflow-hidden">

        {/* Left Sidebar (Fixed width) */}
        <Sidebar />

        <main className="flex-1 h-full relative flex flex-col min-w-0">

          {/* TOP RIGHT CONTROLS */}
          <div className="absolute top-2.5 right-5 z-50 flex items-center gap-4">

              <div className={`transition-opacity duration-200 ${isOpen ? 'opacity-0 pointer-events-none' : 'opacity-100'}`}>
                <ThemeToggle />
              </div>

            {/* Overlay Mode Toggle */}
            <button
              onClick={() => setOverlayMode(true)}
              className="w-5 h-5 flex items-center justify-center cursor-pointer opacity-40 hover:opacity-100 transition-all duration-200"
              title="Overlay mode (Ctrl+Space)"
            >
              <img src={overlayIcon} alt="Overlay" className="w-full h-full" />
            </button>

            {/* Desktop Toggle Button */}
            {showDesktopToggle && (
              <button
                onClick={toggleEnvironment}
                className={`
                    w-5 h-5 flex items-center justify-center cursor-pointer transition-all duration-200
                    ${isOpen ? 'opacity-100 hover:opacity-60' : 'opacity-40 hover:opacity-100'}
                `}
              >
                <img src={desktopIcon} alt="Toggle Env" className="w-full h-full" />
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
