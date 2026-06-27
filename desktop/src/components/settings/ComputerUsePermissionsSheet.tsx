/**
 * Right-side sheet that walks the user through the two macOS permissions the
 * Computer Use (nut.js) MCP needs before it can work:
 *   • Accessibility   — mouse/keyboard control; takes effect live.
 *   • Screen Recording — screenshots; macOS caches the decision at launch, so a
 *     fresh grant only registers after Crux restarts.
 *
 * Status is polled while the sheet is open (and re-checked on window focus) so
 * the dots update live as the user toggles switches in System Settings. Connect
 * is hard-gated: it only fires once both permissions are granted and no restart
 * is pending.
 */

import { useCallback, useEffect, useState } from 'react';
import { useTheme } from '../../context/ThemeContext';

interface ComputerUsePermissionsSheetProps {
  isOpen: boolean;
  onClose: () => void;
  /** Invoked when both permissions are granted and the user confirms. */
  onConfirm: () => void;
  /** Primary button label — "Connect" for a fresh connect, "Done" when fixing
   *  permissions on an already-connected connector. */
  primaryLabel?: string;
}

const TITLEBAR_PX = 36;
const POLL_MS = 1500;

type PermStatus = 'granted' | 'denied' | 'restricted' | 'not-determined';

const isGranted = (s: PermStatus | undefined): boolean => s === 'granted';

const Dot = ({ ok }: { ok: boolean }) => (
  <span
    className={`mt-1 w-2 h-2 rounded-full shrink-0 ${ok ? 'bg-green-500' : 'bg-yellow-500'}`}
    aria-hidden
  />
);

const ComputerUsePermissionsSheet = ({
  isOpen,
  onClose,
  onConfirm,
  primaryLabel = 'Connect',
}: ComputerUsePermissionsSheetProps) => {
  const { theme, surface } = useTheme();
  const isDark = theme === 'dark';
  const isGlass = surface === 'glass';

  const [mounted, setMounted] = useState<boolean>(isOpen);
  const [shown, setShown] = useState<boolean>(false);
  const [accessibility, setAccessibility] = useState<PermStatus>('not-determined');
  const [screenRecording, setScreenRecording] = useState<PermStatus>('not-determined');
  // True once a mid-session Screen Recording grant is detected — the running
  // process launched without it, so a restart is required before it works.
  const [needsRestart, setNeedsRestart] = useState<boolean>(false);

  const refresh = useCallback(async () => {
    const api = window.electronAPI;
    if (!api?.checkComputerUsePermissions) return;
    const perms = await api.checkComputerUsePermissions();
    setAccessibility(perms.accessibility);
    setScreenRecording(perms.screenRecording);
    setNeedsRestart(
      perms.screenRecordingAtLaunch !== 'granted' && perms.screenRecording === 'granted',
    );
  }, []);

  // Mount/unmount with the slide animation (mirrors ConnectorSetupGuideSheet).
  useEffect(() => {
    if (isOpen) {
      setMounted(true);
      const id = requestAnimationFrame(() => setShown(true));
      return () => cancelAnimationFrame(id);
    }
    setShown(false);
    const t = setTimeout(() => setMounted(false), 280);
    return () => clearTimeout(t);
  }, [isOpen]);

  // Poll while open + re-check on window focus (catches grants made in Settings).
  useEffect(() => {
    if (!isOpen) return;
    void refresh();
    const interval = setInterval(refresh, POLL_MS);
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, [isOpen, refresh]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!mounted) return null;

  const screenReady = isGranted(screenRecording) && !needsRestart;
  const allReady = isGranted(accessibility) && screenReady;

  const openSettings = (which: 'accessibility' | 'screen-recording') => {
    window.electronAPI?.openComputerUsePermission?.(which);
  };
  const requestAccessibility = () => {
    // Fires the native prompt; fall through to a settings deep-link either way.
    void window.electronAPI?.requestAccessibility?.().then(refresh);
    openSettings('accessibility');
  };

  const rowBorder = isDark ? 'border-[#2a2a2a]' : 'border-[#e0e0e0]';

  return (
    <>
      <div
        className={`fixed inset-0 z-50 transition-opacity duration-200 ${shown ? 'opacity-100' : 'opacity-0'}`}
        style={{ backgroundColor: 'rgba(0,0,0,0.4)', top: TITLEBAR_PX }}
        onClick={onClose}
        aria-hidden
      />
      <aside
        role="dialog"
        aria-label="Computer Use permissions"
        className={`glass-surface fixed right-0 bottom-0 z-50 w-full max-w-[560px] flex flex-col shadow-2xl transition-transform duration-[280ms] ease-out border-l ${
          isDark ? 'bg-dark-bg border-[#2a2a2a]' : 'bg-light-bg border-[#e0e0e0]'
        }`}
        style={{
          top: TITLEBAR_PX,
          transform: shown ? 'translateX(0)' : 'translateX(100%)',
          ...(isGlass
            ? { backgroundColor: isDark ? 'rgba(18, 22, 30, 0.94)' : 'rgba(250, 249, 245, 0.94)' }
            : {}),
        }}
      >
        <div className={`flex items-center justify-between px-6 py-4 border-b ${rowBorder}`}>
          <div>
            <h2 className="text-md font-semibold font-family-satoshi text-light-text-primary dark:text-white">
              Allow Crux to control your computer
            </h2>
            <p className="text-xs font-family-satoshi text-light-text-secondary dark:text-dark-text-secondary mt-0.5">
              macOS needs two permissions before Computer Use can run.
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-gray-100 dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors"
            aria-label="Close"
          >
            <svg
              className="w-4 h-4 text-light-text-secondary dark:text-dark-text-secondary"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-6 font-family-satoshi text-sm text-light-text-primary dark:text-white flex flex-col gap-4">
          {/* Accessibility */}
          <div className={`rounded-xl border p-4 ${rowBorder}`}>
            <div className="flex items-start gap-2.5">
              <Dot ok={isGranted(accessibility)} />
              <div className="flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">Accessibility</span>
                  <span
                    className={`text-xs ${
                      isGranted(accessibility)
                        ? 'text-green-600 dark:text-green-400'
                        : 'text-light-text-secondary dark:text-dark-text-secondary'
                    }`}
                  >
                    {isGranted(accessibility) ? 'Granted' : 'Not granted'}
                  </span>
                </div>
                <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary mt-1">
                  Lets Crux move the mouse and type on your behalf. Takes effect immediately.
                </p>
                {!isGranted(accessibility) && (
                  <button
                    onClick={requestAccessibility}
                    className="mt-2.5 text-xs px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white cursor-pointer transition-colors"
                  >
                    Open Accessibility settings
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Screen Recording */}
          <div className={`rounded-xl border p-4 ${rowBorder}`}>
            <div className="flex items-start gap-2.5">
              <Dot ok={screenReady} />
              <div className="flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">Screen Recording</span>
                  <span
                    className={`text-xs ${
                      screenReady
                        ? 'text-green-600 dark:text-green-400'
                        : 'text-light-text-secondary dark:text-dark-text-secondary'
                    }`}
                  >
                    {screenReady ? 'Granted' : needsRestart ? 'Restart needed' : 'Not granted'}
                  </span>
                </div>
                <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary mt-1">
                  Lets Crux see your screen to take screenshots. Requires a restart after granting.
                </p>
                {!isGranted(screenRecording) && (
                  <button
                    onClick={() => openSettings('screen-recording')}
                    className="mt-2.5 text-xs px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white cursor-pointer transition-colors"
                  >
                    Open Screen Recording settings
                  </button>
                )}
                {needsRestart && (
                  <div className="mt-2.5">
                    <button
                      onClick={() => window.electronAPI?.relaunchApp?.()}
                      className="text-xs px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white cursor-pointer transition-colors"
                    >
                      Restart Crux to finish
                    </button>
                    <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary mt-1.5">
                      The grant only takes effect after Crux relaunches.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className={`px-6 py-4 border-t ${rowBorder} flex items-center justify-end gap-2`}>
          <button
            onClick={onClose}
            className="text-xs px-3 py-2 rounded-lg cursor-pointer text-light-text-secondary dark:text-dark-text-secondary hover:bg-gray-100 dark:hover:bg-[#2a2a2a] transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={() => allReady && onConfirm()}
            disabled={!allReady}
            className={`text-xs px-4 py-2 rounded-lg transition-colors ${
              allReady
                ? 'bg-blue-600 hover:bg-blue-700 text-white cursor-pointer'
                : 'bg-gray-200 dark:bg-[#2a2a2a] text-light-text-secondary dark:text-dark-text-secondary cursor-not-allowed'
            }`}
          >
            {primaryLabel}
          </button>
        </div>
      </aside>
    </>
  );
};

export default ComputerUsePermissionsSheet;
