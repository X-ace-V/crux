import { memo } from 'react';
import { useTheme } from '../context/ThemeContext';
import { useToastSlot } from './toastSlot';

interface ApiKeyToastProps {
  onClose: () => void;
}

const ApiKeyToast = ({ onClose }: ApiKeyToastProps) => {
  const { theme, surface } = useTheme();
  const isDark = theme === 'dark';
  const isGlass = surface === 'glass';

  // Only render if we hold the shared top-center slot (newest toast wins).
  const isTop = useToastSlot(true);
  if (!isTop) return null;

  // Glass: keep the colored tint at low opacity so the wallpaper shows through
  // with blur; foreground color/border preserve the error signal.
  const bgColor = isGlass
    ? 'rgba(127, 29, 29, 0.22)'
    : (isDark ? 'rgba(127, 29, 29, 0.50)' : 'rgba(255, 200, 200, 0.35)');
  // No backdrop-filter: in glass the OS material (macOS vibrancy / Win11
  // acrylic) already blurs behind it, and adding a blur layer on mount
  // re-rasters the whole window's blur stack for a frame (visible flicker).
  // The translucent bg reads as glass on its own. Solid mode had no blur here.

  return (
    <div className="fixed top-0 left-0 right-0 z-9999 pointer-events-none flex flex-col items-center pt-14 px-4 animate-fade-in">
      <div
        className="pointer-events-auto flex items-center gap-2.5 py-2 px-5 font-family-satoshi text-sm font-medium max-w-2xl"
        style={{
          backgroundColor: bgColor,
          border: `1px solid ${isDark ? 'rgba(185, 28, 28, 0.60)' : 'rgba(248, 140, 140, 0.50)'}`,
          borderRadius: 10,
          color: isDark ? '#fca5a5' : '#e07070',
        }}
      >
        <svg className="w-4.5 h-4.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4.5c-.77-.833-2.694-.833-3.464 0L3.34 16.5c-.77.833.192 2.5 1.732 2.5z" />
        </svg>
        <span>API key is not set</span>
        <button
          onClick={onClose}
          className="ml-auto opacity-70 hover:opacity-100 cursor-pointer transition-opacity"
        >
          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>
    </div>
  );
};

export default memo(ApiKeyToast);
