/** Root component — sets up routing, context providers, and the overlay shortcut. */

import { HashRouter, Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { ThemeProvider } from './context/ThemeContext';
import { EnvironmentProvider } from './context/EnvironmentContext';
import { TabProvider } from './context/TabContext';
import MainLayout from './layouts/MainLayout';
import ChatPage from './pages/ChatPage';
import SearchPage from './pages/SearchPage';
import SettingsPage from './pages/SettingsPage';
import TelegramAuthPage, { TELEGRAM_LINK_RESULT_EVENT, type TelegramLinkResultDetail } from './pages/TelegramAuthPage';
import DiscordAuthPage from './pages/DiscordAuthPage';
import { WorkspaceProvider } from './context/WorkspaceContext';
import { TerminalProvider } from './context/TerminalContext';
import { UserProvider } from './context/UserContext';
import { BillingProvider, useBilling } from './context/BillingContext';
import BillingToast from './components/BillingToast';
import RouteSync from './components/RouteSync';
import TabSessionBridge from './components/TabSessionBridge';
import { useEnvironment } from './context/EnvironmentContext';
import { useWorkspace } from './context/WorkspaceContext';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useOverlayShortcut } from './hooks/useOverlayShortcut';
import { useTabs, type Tab } from './context/TabContext';
import { consumePendingOverlaySettings } from './lib/pendingOverlaySettings';
import { fetchVersionPolicy, isVersionBelow } from './lib/versionPolicy';
import IntroVideo from './components/IntroVideo';

// Routes `crux://*` deep links into the renderer. Must be mounted inside
// <HashRouter> so it works from any screen.
function DeepLinkRouter() {
  const navigate = useNavigate();

  useEffect(() => {
    const cleanupTelegramAuth = window.electronAPI?.onDeepLinkTelegramAuth?.((token) => {
      if (!token) return;
      navigate(`/telegram-auth/${encodeURIComponent(token)}`, { replace: true });
    });
    const cleanupBillingReturn = window.electronAPI?.onDeepLinkBillingReturn?.((result) => {
      window.dispatchEvent(new CustomEvent('crux:billing-return', { detail: result }));
      navigate('/settings/billing', { replace: false });
    });
    return () => {
      cleanupTelegramAuth?.();
      cleanupBillingReturn?.();
    };
  }, [navigate]);

  return null;
}

// Once per app load — AppShell can remount, the outdated-version warning shouldn't repeat.
let versionPolicyChecked = false;

function AppShell() {
  const { setOverlayMode, isOverlayMode } = useEnvironment();
  const { sessionId, isAgentWorking, showWorkspaceToast } = useWorkspace();
  const { openSettingsTab, tabs, addTab, switchTab } = useTabs();
  const { isPaid, promptUpgrade } = useBilling();
  const location = useLocation();

  // Bridge for the Telegram-link deeplink: TelegramAuthPage runs the API
  // call invisibly, dispatches this event, then routes back to `/`. We're
  // mounted inside WorkspaceProvider, so we can surface the result via the
  // shared workspace toast — no full-page takeover, no layout disruption.
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<TelegramLinkResultDetail>).detail;
      if (!detail) return;
      if (detail.success) {
        const suffix = detail.displayName ? ` (${detail.displayName})` : '';
        showWorkspaceToast('connected', `Telegram linked${suffix}`, 3000);
      } else {
        showWorkspaceToast('disconnected', detail.message || 'Telegram link failed', 4000);
      }
    };
    window.addEventListener(TELEGRAM_LINK_RESULT_EVENT, handler);
    return () => window.removeEventListener(TELEGRAM_LINK_RESULT_EVENT, handler);
  }, [showWorkspaceToast]);

  // Post-update confirmation. Main stamps the running version each boot; when
  // a launch follows an install (pill click or silent install-on-quit) it
  // returns the previous version exactly once here — so the toast fires once
  // per update, no matter how the install happened or how often we remount.
  useEffect(() => {
    window.electronAPI?.getAppUpdateInfo?.().then((info) => {
      if (info?.updatedFrom) {
        showWorkspaceToast('connected', `Crux updated to v${info.version}`, 6000);
      }
    }).catch(() => { /* bridge unavailable (web/dev) — nothing to show */ });
  }, [showWorkspaceToast]);

  // Boot-time minimum-version check against the hosted policy. Advisory only —
  // silent on web/dev (no bridge), fetch failure, or no minimum set. Declared
  // after the post-update effect so its one-shot getAppUpdateInfo read wins.
  useEffect(() => {
    if (versionPolicyChecked) return;
    versionPolicyChecked = true;
    (async () => {
      const api = window.electronAPI;
      if (!api?.getHostedUrl || !api.getAppUpdateInfo) return;
      const [hostedUrl, info] = await Promise.all([api.getHostedUrl(), api.getAppUpdateInfo()]);
      if (!hostedUrl || !info?.version) return;
      const policy = await fetchVersionPolicy(hostedUrl);
      if (policy?.minimumVersion && isVersionBelow(info.version, policy.minimumVersion)) {
        showWorkspaceToast(
          'disconnected',
          'Your Crux version is outdated and may not work correctly. It will update automatically — or check Settings > General.',
          12000,
        );
      }
    })().catch(() => { /* advisory only */ });
  }, [showWorkspaceToast]);

  // Ctrl+Shift+Space (Cmd on macOS) toggles overlay mode. Pressing it while
  // the overlay is up returns to the main window — same combo, both ways —
  // so the user never has to reach for a different key to bail out. Open
  // path is gated on the chat page (`/` or `/c/:sessionId`) and on the agent
  // not being mid-response; close path is unconditional, otherwise an open
  // overlay would feel sticky.
  const toggleOverlay = useCallback(() => {
    if (isOverlayMode) {
      setOverlayMode(false);
      return;
    }
    if (isAgentWorking) return;
    const path = location.pathname;
    const onChatPage = path === '/' || path.startsWith('/c/');
    if (!onChatPage) return;
    if (!isPaid) {
      promptUpgrade('Upgrade to Crux Pro to use overlay mode');
      return;
    }
    setOverlayMode(true, { sessionId });
  }, [sessionId, setOverlayMode, isAgentWorking, isOverlayMode, location.pathname, isPaid, promptUpgrade]);
  useOverlayShortcut(toggleOverlay);

  // Report the desktop's live session to the main process so the global
  // shortcut can carry it into the overlay. Null = new chat. The main process
  // wipes this on soft-close, so a cold shortcut from the tray starts fresh.
  useEffect(() => {
    window.electronAPI?.notifyCurrentSession?.(sessionId ?? null);
  }, [sessionId]);

  // When the overlay closes, land on the RIGHT tab instead of clobbering the
  // current one. Fresh refs keep the IPC listener registered once while reading
  // the latest tabs. A session started in the overlay ("New chat") must NOT
  // replace the active tab's session — it should open its own tab.
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const addTabRef = useRef(addTab);
  addTabRef.current = addTab;
  const switchTabRef = useRef(switchTab);
  switchTabRef.current = switchTab;
  const lastOverlayReturnRef = useRef<{ id: string; at: number } | null>(null);
  useEffect(() => {
    const cleanup = window.electronAPI?.onOverlaySessionUpdate?.((returnedSessionId) => {
      if (!returnedSessionId) return;
      // Dedupe rapid duplicate fires for a single overlay-close (main.js can send
      // from more than one path) so one new session can't spawn two tabs.
      const now = Date.now();
      const last = lastOverlayReturnRef.current;
      if (last && last.id === returnedSessionId && now - last.at < 1500) return;
      lastOverlayReturnRef.current = { id: returnedSessionId, at: now };

      // Reload from DB — the overlay may have added messages to this session.
      window.dispatchEvent(new CustomEvent('overlay-session-return', { detail: { sessionId: returnedSessionId } }));

      // Already open in a tab → select it (no-op if it's already the active tab,
      // i.e. the same session was simply continued in the overlay). Otherwise the
      // session was freshly created in the overlay → open a NEW tab, leaving the
      // current tab's session untouched. switchTab/addTab handle the navigation.
      const existing = tabsRef.current.find((t: Tab) => t.type !== 'settings' && t.sessionId === returnedSessionId);
      if (existing) {
        switchTabRef.current(existing.id);
      } else {
        addTabRef.current(returnedSessionId);
      }
    });
    return () => cleanup?.();
  }, []);

  // Main process refuses overlay launches for unpaid users (global shortcut /
  // tray paths). Surface the upgrade toast when that happens.
  useEffect(() => {
    const cleanup = window.electronAPI?.onOverlayBlockedUnpaid?.(() => {
      promptUpgrade('Upgrade to Crux Pro to use overlay mode');
    });
    return () => cleanup?.();
  }, [promptUpgrade]);

  // Overlay→main handoff: when the overlay disables itself after a click on
  // the "Open Settings" action of an error toast (e.g. missing Deepgram key),
  // it leaves a pending-section flag in localStorage. Consume it and route.
  useEffect(() => {
    const consumeAndRoute = () => {
      const section = consumePendingOverlaySettings();
      if (section) openSettingsTab(section);
    };
    consumeAndRoute();
    const cleanup = window.electronAPI?.onOverlayModeChanged?.((enabled) => {
      if (!enabled) consumeAndRoute();
    });
    return () => cleanup?.();
  }, [openSettingsTab]);

  return (
    <>
      <TabSessionBridge />
      <MainLayout />
    </>
  );
}

// First-launch-only gate. Reads the persisted "intro seen" flag before
// rendering the router, so the video plays once on the very first launch and
// the normal app takes over afterwards. `seen === null` means we're still resolving the flag — render
// nothing rather than flashing the router or the video. Falls back to
// localStorage on the web/dev build where the Electron bridge isn't present.
const INTRO_SEEN_KEY = 'crux_intro_seen';

function IntroGate({ children }: { children: React.ReactNode }) {
  const [seen, setSeen] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const api = window.electronAPI;
        const value = api?.getIntroSeen
          ? await api.getIntroSeen()
          : localStorage.getItem(INTRO_SEEN_KEY) === '1';
        if (!cancelled) setSeen(!!value);
      } catch {
        // If the flag can't be read, don't trap the user behind a video —
        // treat it as already seen and let the app proceed.
        if (!cancelled) setSeen(true);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const handleFinish = useCallback(() => {
    setSeen(true);
    const api = window.electronAPI;
    if (api?.markIntroSeen) {
      api.markIntroSeen().catch(() => {});
    } else {
      try { localStorage.setItem(INTRO_SEEN_KEY, '1'); } catch { /* no-op */ }
    }
  }, []);

  if (seen === null) return null;
  if (!seen) return <IntroVideo onFinish={handleFinish} />;
  return <>{children}</>;
}

function App() {
  return (
    <ThemeProvider>
      <EnvironmentProvider>
        <IntroGate>
        <HashRouter>
          <DeepLinkRouter />
          <Routes>
            {/* Standalone routes — no layout */}
            <Route path="/telegram-auth/:token" element={<TelegramAuthPage />} />
            <Route path="/discord-auth/:token" element={<DiscordAuthPage />} />

            {/* App routes — all providers */}
            <Route path="/" element={
              <UserProvider>
                <BillingProvider>
                  <TabProvider>
                    <WorkspaceProvider>
                      <TerminalProvider>
                        <BillingToast />
                        <AppShell />
                      </TerminalProvider>
                    </WorkspaceProvider>
                  </TabProvider>
                </BillingProvider>
              </UserProvider>
            }>
              <Route index element={
                <>
                  <RouteSync />
                  <ChatPage />
                </>
              } />

              <Route path="c/:sessionId" element={
                <>
                  <RouteSync />
                  <ChatPage />
                </>
              } />

              <Route path="search" element={
                <>
                  <RouteSync />
                  <ChatPage />
                  <SearchPage />
                </>
              } />
              <Route path="settings/:tab?" element={<SettingsPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </HashRouter>
        </IntroGate>
      </EnvironmentProvider>
    </ThemeProvider>
  );
}

export default App;
