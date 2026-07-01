/**
 * Error UI for the plugin add/edit modals. Shows a compact, single-line banner
 * with a "See details" action, and an in-modal overlay (absolutely positioned
 * over the modal body, so the modal keeps its size) with the full message and a
 * Back button. The message box itself is adaptive: it hugs a short message and
 * caps a long one with a max-height + scroll, so it never overflows.
 *
 * Relies on the modal container being `relative`.
 */

import { useState, memo } from "react";

interface PluginErrorNoticeProps {
  message: string;
}

const PluginErrorNotice = ({ message }: PluginErrorNoticeProps) => {
  const [showDetails, setShowDetails] = useState(false);

  return (
    <>
      <div className="mb-4 flex items-center gap-3 p-3 rounded-lg bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 text-sm font-family-satoshi">
        <span className="flex-1 min-w-0 truncate">{message}</span>
        <button
          type="button"
          onClick={() => setShowDetails(true)}
          className="shrink-0 text-xs font-medium underline underline-offset-2 hover:opacity-80 cursor-pointer"
        >
          See details
        </button>
      </div>

      {showDetails && (
        <div className="absolute inset-0 z-10 rounded-2xl bg-light-bg dark:bg-dark-input p-6 overflow-y-auto">
          <button
            type="button"
            onClick={() => setShowDetails(false)}
            className="flex items-center gap-1.5 mb-4 text-sm font-medium text-light-text-primary dark:text-white hover:opacity-80 cursor-pointer font-family-satoshi"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" className="shrink-0">
              <path d="M15 18l-6-6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Back
          </button>
          <h3 className="text-base font-semibold text-light-text-primary dark:text-white font-family-satoshi mb-2">
            Error details
          </h3>
          {/* Adaptive: hugs a short message, caps + scrolls a long one. */}
          <div className="max-h-[50vh] overflow-y-auto rounded-lg bg-red-50 dark:bg-red-900/20 p-3 text-sm text-red-700 dark:text-red-300 font-family-satoshi whitespace-pre-wrap break-words">
            {message}
          </div>
        </div>
      )}
    </>
  );
};

export default memo(PluginErrorNotice);
