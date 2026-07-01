/**
 * Standalone, detail-only modal opened from a plugin row's "See details". Shows
 * just the full (already sanitized) error, no form and no Back button. Dismissed
 * by clicking outside, pressing Escape, or the close icon. The message box caps
 * its height and scrolls so a very long error never overflows the screen.
 */

import { useEffect, memo } from "react";

interface PluginErrorDetailsModalProps {
  message: string;
  onClose: () => void;
}

const PluginErrorDetailsModal = ({ message, onClose }: PluginErrorDetailsModalProps) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" onClick={onClose}>
      <div className="absolute inset-0 bg-black/60" />

      <div
        className="glass-surface relative w-full max-w-lg mx-4 rounded-2xl bg-light-bg dark:bg-dark-input border border-light-sidebar-stroke dark:border-dark-sidebar-stroke p-6 shadow-2xl h-[560px] max-h-[85vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute top-4 right-4 text-light-text-secondary dark:text-dark-text-secondary hover:opacity-80 cursor-pointer"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
            <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>

        <h2 className="text-lg font-semibold text-light-text-primary dark:text-white font-family-satoshi mb-3 pr-6">
          Error details
        </h2>
        {/* The box hugs its content (small for a short message) and caps + scrolls
            within the remaining space for a long one, so it never fills the whole
            fixed-height modal. The leftover area stays plain modal background. */}
        <div className="flex-1 min-h-0">
          <div className="max-h-full overflow-y-auto rounded-lg bg-red-50 dark:bg-red-900/20 p-3 text-sm text-red-700 dark:text-red-300 font-family-satoshi whitespace-pre-wrap break-words">
            {message}
          </div>
        </div>
      </div>
    </div>
  );
};

export default memo(PluginErrorDetailsModal);
