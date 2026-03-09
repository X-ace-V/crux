import { useState, useEffect, useRef } from "react";
import { checkChromeBridgeHealth } from "../../api/coworkApi";
import { openExternalUrl } from "../../utils/openExternal";

interface ChromeExtensionSetupModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConnected: () => void;
  extensionUrl?: string;
}

const ChromeExtensionSetupModal = ({
  isOpen,
  onClose,
  onConnected,
  extensionUrl,
}: ChromeExtensionSetupModalProps) => {
  const [extensionDetected, setExtensionDetected] = useState(false);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Poll for extension connection when modal is open
  useEffect(() => {
    if (!isOpen) {
      setExtensionDetected(false);
      return;
    }

    const poll = async () => {
      const health = await checkChromeBridgeHealth();
      if (health.extensionConnected) {
        setExtensionDetected(true);
        if (intervalRef.current) {
          clearInterval(intervalRef.current);
          intervalRef.current = null;
        }
        setTimeout(() => onConnected(), 1000);
      }
    };

    // Start polling
    poll();
    intervalRef.current = setInterval(poll, 2000);

    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, [isOpen, onConnected]);

  if (!isOpen) return null;

  return (
    <>
      {/* Backdrop */}
      <div className="fixed inset-0 bg-black/50 z-50" onClick={onClose} />

      {/* Modal */}
      <div className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[28rem] rounded-xl p-6 shadow-xl border bg-white dark:bg-dark-bg border-[#e0e0e0] dark:border-[#333]">
        <h3 className="text-sm font-semibold font-family-satoshi text-light-text-primary dark:text-white mb-1">
          Connect Chrome Browser
        </h3>
        <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi mb-5">
          Install the Chrome extension to let Crux control your browser.
        </p>

        {/* Steps */}
        <div className="space-y-4 mb-6">
          {/* Step 1 */}
          <div className="flex gap-3">
            <div className="flex-shrink-0 w-6 h-6 rounded-full bg-light-sidebar-stroke dark:bg-dark-sidebar-stroke flex items-center justify-center text-xs font-semibold text-light-text-primary dark:text-white">
              1
            </div>
            <div className="flex-1">
              <p className="text-sm font-medium font-family-satoshi text-light-text-primary dark:text-white mb-1.5">
                Download the extension
              </p>
              <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi mb-2">
                Download and extract the latest release from GitHub.
              </p>
              {extensionUrl && (
                <button
                  onClick={() => openExternalUrl(extensionUrl)}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium font-family-satoshi bg-light-text-primary dark:bg-white text-white dark:text-dark-bg cursor-pointer hover:opacity-90 transition-opacity"
                >
                  Download Extension
                </button>
              )}
            </div>
          </div>

          {/* Step 2 */}
          <div className="flex gap-3">
            <div className="flex-shrink-0 w-6 h-6 rounded-full bg-light-sidebar-stroke dark:bg-dark-sidebar-stroke flex items-center justify-center text-xs font-semibold text-light-text-primary dark:text-white">
              2
            </div>
            <div className="flex-1">
              <p className="text-sm font-medium font-family-satoshi text-light-text-primary dark:text-white mb-1">
                Load in Chrome
              </p>
              <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
                Open <span className="font-mono text-[11px]">chrome://extensions</span>, enable Developer Mode,
                click "Load unpacked" and select the extracted folder.
              </p>
            </div>
          </div>

          {/* Step 3 */}
          <div className="flex gap-3">
            <div className="flex-shrink-0 w-6 h-6 rounded-full bg-light-sidebar-stroke dark:bg-dark-sidebar-stroke flex items-center justify-center text-xs font-semibold text-light-text-primary dark:text-white">
              3
            </div>
            <div className="flex-1">
              <p className="text-sm font-medium font-family-satoshi text-light-text-primary dark:text-white mb-1">
                Done
              </p>
              <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
                The extension will connect automatically once installed.
              </p>
            </div>
          </div>
        </div>

        {/* Status indicator */}
        <div className="flex items-center gap-2 mb-4 px-3 py-2.5 rounded-lg bg-[#f5f5f5] dark:bg-[#1a1a1a]">
          {extensionDetected ? (
            <>
              <div className="w-2 h-2 rounded-full bg-green-500" />
              <span className="text-xs font-medium font-family-satoshi text-green-600 dark:text-green-400">
                Extension connected!
              </span>
            </>
          ) : (
            <>
              <div className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
              <span className="text-xs font-medium font-family-satoshi text-light-text-secondary dark:text-dark-text-secondary">
                Waiting for extension...
              </span>
            </>
          )}
        </div>

        {/* Actions */}
        <div className="flex justify-end">
          <button
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg text-xs font-medium font-family-satoshi border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white cursor-pointer hover:bg-gray-50 dark:hover:bg-[#2a2a2a]"
          >
            Cancel
          </button>
        </div>
      </div>
    </>
  );
};

export default ChromeExtensionSetupModal;
