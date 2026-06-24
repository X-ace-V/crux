import { memo } from 'react';
import { useTheme } from '../context/ThemeContext';
import FadeClip from './common/FadeClip';

export type WorkspaceToastKind = 'connecting' | 'connected' | 'disconnecting' | 'disconnected';

interface WorkspaceToastProps {
  kind: WorkspaceToastKind;
  message: string;
  onClose: () => void;
}

const WorkspaceToast = ({ kind, message, onClose }: WorkspaceToastProps) => {
  const { theme, surface } = useTheme();
  const isDark = theme === 'dark';
  const isGlass = surface === 'glass';

  const isInProgress = kind === 'connecting' || kind === 'disconnecting';
  const isSuccess = kind === 'connected';

  const accent = isSuccess ? '#016fd6' : isInProgress ? (isDark ? '#9ca3af' : '#6b7280') : (isDark ? '#9ca3af' : '#6b7280');

  // Glass mode: very translucent dark surface so the wallpaper shows through,
  // backed by the same blur+saturate recipe `.glass-surface` uses elsewhere.
  const bgColor = isGlass
    ? 'rgba(0, 0, 0, 0.22)'
    : (isDark ? 'rgba(30, 41, 59, 0.75)' : 'rgba(255, 255, 255, 0.85)');
  const borderColor = isGlass
    ? 'rgba(255, 255, 255, 0.12)'
    : (isDark ? 'rgba(148, 163, 184, 0.30)' : 'rgba(203, 213, 225, 0.80)');
  // Glass: skip the per-toast backdrop-filter — the OS material (macOS
  // vibrancy / Win11 acrylic) already blurs behind it, and mounting a new blur
  // layer on top of that material re-rasters the whole window's blur stack for
  // a frame (visible flicker on toast appear). The translucent bg still reads
  // as glass. Solid mode keeps its normal in-app blur (no OS material there).
  const blur = isGlass ? undefined : 'blur(12px)';

  return (
    <div className="fixed top-0 left-0 right-0 z-9999 pointer-events-none flex flex-col items-center pt-14 px-4 animate-fade-in">
      <div
        className="pointer-events-auto flex items-center gap-2.5 py-2 px-5 font-family-satoshi text-sm font-medium max-w-2xl"
        style={{
          backgroundColor: bgColor,
          border: `1px solid ${borderColor}`,
          borderRadius: 10,
          color: accent,
          backdropFilter: blur,
          WebkitBackdropFilter: blur,
        }}
      >
        {isInProgress ? (
          <svg className="w-4 h-4 shrink-0 animate-spin" viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2.5" strokeOpacity="0.25" />
            <path d="M22 12a10 10 0 0 1-10 10" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
          </svg>
        ) : (
          <svg className="w-4.5 h-4.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            {isSuccess ? (
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
            ) : (
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-7l-2-2H5a2 2 0 00-2 2z" />
            )}
          </svg>
        )}
        <FadeClip className="flex-1 min-w-0">{message}</FadeClip>
        <button
          onClick={onClose}
          className="ml-auto opacity-70 hover:opacity-100 cursor-pointer transition-opacity"
          style={{ color: accent }}
        >
          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>
    </div>
  );
};

export default memo(WorkspaceToast);
