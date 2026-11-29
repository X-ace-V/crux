import { memo, useState, useCallback, useRef, useEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import Sidebar from '../components/sidebar/Sidebar';
import { useEnvironment } from '../context/EnvironmentContext';
import { useWorkspace } from '../context/WorkspaceContext';
import { useTheme } from '../context/ThemeContext';
import { useBilling } from '../context/BillingContext';
import { fetchProjectFiles } from '../api/workspaceApi';
import DesktopWhite from '../assets/desktop-white.svg';
import DesktopBlack from '../assets/desktop-black.svg';
import DocsWhite from '../assets/docs-white.svg';
import DocsBlack from '../assets/docs-black.svg';
import OverlayWhite from '../assets/overlay-white.svg';
import OverlayBlack from '../assets/overlay-black.svg';
import BashWhite from '../assets/bash-white.svg';
import BashBlack from '../assets/bash.svg';
import LogoWhite from '../assets/logo-white.svg';
import LogoBlack from '../assets/logo-black.svg';
import TitleBar from '../components/TitleBar';
import TerminalPanel from '../components/terminal/TerminalPanel';
import { useTerminal } from '../context/TerminalContext';
import DropOverlay from '../components/uploads/DropOverlay';
import ConnectionBanner from '../components/ConnectionBanner';
import useIsMobile from '../hooks/useIsMobile';

export interface MainLayoutOutletContext {
  droppedFiles: File[] | null;
  clearDroppedFiles: () => void;
}

const MainLayout = () => {
  const { toggleFiles, toggleDiffs, isOpen, computerTab, setOverlayMode, isSidebarExpanded, setSidebarExpanded, setActiveSessionId: setEnvActiveSessionId } = useEnvironment();
  const { sessionId, messages, runtime, fileDiffs, toolEvents, isAgentWorking } = useWorkspace();
  const { toggle: toggleTerminal, isOpen: isTerminalOpen } = useTerminal();

  // The terminal spawns a shell on THIS machine, so it only makes sense for
  // local chats. Cloud chats run in the remote sandbox — no local terminal.
  const terminalAvailable = runtime === 'local';

  // Push the active sessionId into EnvironmentContext so panel state
  // (open/closed, files vs diffs, artifacts) is saved and restored per chat.
  // EnvironmentProvider wraps WorkspaceProvider in App.tsx, so it can't pull this
  // directly — MainLayout sits below both and bridges them.
  useEffect(() => {
    setEnvActiveSessionId(sessionId);
  }, [sessionId, setEnvActiveSessionId]);
  const { isPaid, promptUpgrade } = useBilling();
  const { theme } = useTheme();
  const isMobile = useIsMobile();
  const location = useLocation();

  const desktopIcon = theme === 'dark' ? DesktopWhite : DesktopBlack;
  const docsIcon = theme === 'dark' ? DocsWhite : DocsBlack;
  const overlayIcon = theme === 'dark' ? OverlayWhite : OverlayBlack;
  const bashIcon = theme === 'dark' ? BashWhite : BashBlack;
  const logoIcon = theme === 'dark' ? LogoWhite : LogoBlack;

  // Surface the file panel whenever the sandbox actually has files — not just
  // when a Write/Edit tool ran. Channel-routed agents (and any agent that uses
  // bash `cp`/python skill scripts) put files in the sandbox without tripping
  // the SDK's diff detection or the file-display tool gate, so the toggle
  // button would otherwise stay hidden even though a CruxEnvironment open
  // would render the files correctly.
  const [sandboxHasFilesBySession, setSandboxHasFilesBySession] = useState<Record<string, boolean>>({});
  const prevAgentWorkingRef = useRef(false);
  const sandboxHasFiles = sessionId ? !!sandboxHasFilesBySession[sessionId] : false;

  const refreshSandboxHasFiles = useCallback(async (id: string) => {
    try {
      const r = await fetchProjectFiles(id);
      setSandboxHasFilesBySession((prev) => ({ ...prev, [id]: r.files.length > 0 }));
    } catch {
      // Swallow — 404 just means the session is gone; we keep the panel hidden.
    }
  }, []);

  useEffect(() => {
    if (!sessionId) return;
    refreshSandboxHasFiles(sessionId);
  }, [sessionId, refreshSandboxHasFiles]);

  useEffect(() => {
    if (sessionId && prevAgentWorkingRef.current && !isAgentWorking) {
      refreshSandboxHasFiles(sessionId);
    }
    prevAgentWorkingRef.current = isAgentWorking;
  }, [isAgentWorking, sessionId, refreshSandboxHasFiles]);

  const hasFiles = sandboxHasFiles
    || fileDiffs.length > 0
    || toolEvents.some(e => e.displayType === 'file' || e.displayType === 'diff');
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

  // preventDefault always (even on Settings): a default drop would navigate the window to the dropped file/link.
  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    if (!dropEnabled) return;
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
    e.preventDefault();
    if (!dropEnabled) return;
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

            {/* Terminal toggle — only once the chat has actually started (a message
                exists). Desktop only; the bottom panel needs the vertical room. */}
            {!isSettingsPage && !isMobile && !isOpen && terminalAvailable && !!sessionId && messages.length > 0 && (
              <button
                onClick={toggleTerminal}
                className={`w-5 h-5 flex items-center justify-center cursor-pointer transition-all duration-200 ${
                  isTerminalOpen ? 'opacity-100 hover:opacity-60' : 'opacity-40 hover:opacity-100'
                }`}
                title="Terminal"
              >
                <img src={bashIcon} alt="Terminal" className="w-full h-full" />
              </button>
            )}

            {/* Overlay Mode Toggle — hide on mobile, settings, and when side panels are open. Disabled while agent works. */}
            {!isSettingsPage && !isOpen && !isMobile && (
              <button
                onClick={() => {
                  if (isAgentWorking) return;
                  if (!isPaid) {
                    promptUpgrade('Upgrade to Crux Pro to use overlay mode');
                    return;
                  }
                  setOverlayMode(true, { sessionId });
                }}
                disabled={isAgentWorking}
                className={`w-5 h-5 flex items-center justify-center transition-all duration-200 ${
                  isAgentWorking
                    ? 'opacity-25 cursor-not-allowed'
                    : !isPaid
                      ? 'opacity-25 cursor-not-allowed'
                      : 'opacity-40 hover:opacity-100 cursor-pointer'
                }`}
                title={isAgentWorking ? 'Wait for the agent to finish before switching modes' : !isPaid ? 'Upgrade to Crux Pro to use overlay mode' : 'Overlay mode (Ctrl+Shift+Space)'}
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

          {/* Grows/shrinks so the terminal panel below can claim height. */}
          <div className="flex-1 min-h-0">
            <Outlet context={outletContext} />
          </div>

          {/* Terminal slides up from the bottom of the content area (chat +
              computer panel), pushing them up. Sidebar is outside <main>, so it
              stays full height — matching the wireframe. */}
          {!isSettingsPage && terminalAvailable && <TerminalPanel />}

        </main>
      </div>

      <DropOverlay visible={isDragging} />
      <ConnectionBanner />
    </div>
  );
};

export default memo(MainLayout);
