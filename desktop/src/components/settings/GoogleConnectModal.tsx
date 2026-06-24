/**
 * Modal that collects the user's own Google OAuth Client ID + Secret (BYOK),
 * saves them, and kicks off the OAuth flow. Lives next to the Google
 * connector row in ConnectorsSettings.
 */

import { memo, useEffect, useState } from 'react';
import { useTheme } from '../../context/ThemeContext';
import { saveGoogleByokCredentials } from '../../api/workspaceApi';
import { extractErrorMessage } from '../../utils/errors';

// Glass mode makes the bg-dark-bg / bg-white tokens transparent, so the modal
// needs an explicit opaque tint to keep the background connector list from
// bleeding through. Matches the Setup Guide sheet's recipe.

interface GoogleConnectModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaved: () => void;     // parent kicks off OAuth + polling after save
  onOpenGuide: () => void;
}

const GoogleConnectModal = ({ isOpen, onClose, onSaved, onOpenGuide }: GoogleConnectModalProps) => {
  const { theme, surface } = useTheme();
  const isDark = theme === 'dark';
  const isGlass = surface === 'glass';

  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setClientId('');
      setClientSecret('');
      setError(null);
      setSubmitting(false);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSave = async () => {
    const id = clientId.trim();
    const secret = clientSecret.trim();
    if (!id || !secret) {
      setError('Both Client ID and Client Secret are required.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await saveGoogleByokCredentials(id, secret);
      onSaved();
    } catch (err: unknown) {
      // Backend already returns a friendly message for the common "wrong key
      // format" case (e.g. not a Google client id). Surface it verbatim.
      setError(extractErrorMessage(err, 'Could not save credentials. Try again.'));
      setSubmitting(false);
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 bg-black/50 z-50"
        onClick={() => { if (!submitting) onClose(); }}
      />
      <div
        className={`glass-surface fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[calc(100%-2rem)] max-w-md rounded-2xl p-6 shadow-2xl border ${
          isDark ? 'bg-dark-bg border-[#333]' : 'bg-white border-[#e0e0e0]'
        }`}
        style={
          isGlass
            ? { backgroundColor: isDark ? 'rgba(18, 22, 30, 0.94)' : 'rgba(250, 249, 245, 0.94)' }
            : undefined
        }
      >
        <div className="flex items-start justify-between mb-1">
          <h3 className="text-md font-semibold font-family-satoshi text-light-text-primary dark:text-white">
            Connect Google Workspace
          </h3>
          <button
            onClick={onOpenGuide}
            className={`text-xs px-2 py-1 rounded-md font-family-satoshi cursor-pointer transition-colors ${
              isDark ? 'bg-[#2a2a2a] text-white hover:bg-[#333]' : 'bg-gray-100 text-gray-900 hover:bg-gray-200'
            }`}
          >
            Open Setup Guide
          </button>
        </div>
        <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi mb-5">
          Paste the Client ID and Client Secret from your Google Cloud OAuth client. Don't have one yet? Open the Setup Guide.
        </p>

        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-light-text-secondary dark:text-dark-text-secondary mb-1.5 font-family-satoshi">
              Client ID
            </label>
            <input
              type="text"
              value={clientId}
              onChange={(e) => { setClientId(e.target.value); setError(null); }}
              disabled={submitting}
              placeholder="123456789-abc...apps.googleusercontent.com"
              className={`w-full px-3 py-2 rounded-lg text-sm font-family-satoshi border outline-none disabled:opacity-50 ${
                isDark
                  ? 'bg-dark-input text-white border-[#333] placeholder:text-gray-500'
                  : 'bg-[#f5f5f5] text-light-text-primary border-[#e0e0e0] placeholder:text-gray-400'
              }`}
              autoFocus
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-light-text-secondary dark:text-dark-text-secondary mb-1.5 font-family-satoshi">
              Client Secret
            </label>
            <input
              type="password"
              value={clientSecret}
              onChange={(e) => { setClientSecret(e.target.value); setError(null); }}
              onKeyDown={(e) => { if (e.key === 'Enter') handleSave(); }}
              disabled={submitting}
              placeholder="GOCSPX-..."
              className={`w-full px-3 py-2 rounded-lg text-sm font-family-satoshi border outline-none disabled:opacity-50 ${
                isDark
                  ? 'bg-dark-input text-white border-[#333] placeholder:text-gray-500'
                  : 'bg-[#f5f5f5] text-light-text-primary border-[#e0e0e0] placeholder:text-gray-400'
              }`}
            />
          </div>
        </div>

        {error && (
          <p className="mt-3 text-xs text-red-500 font-family-satoshi">{error}</p>
        )}

        <p className="mt-4 text-[11px] text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi leading-relaxed">
          Your keys are encrypted and stored only on this device. They never leave your machine.
        </p>

        <div className="flex gap-2 justify-end mt-5">
          <button
            onClick={onClose}
            disabled={submitting}
            className="px-3 py-1.5 rounded-lg text-xs font-medium font-family-satoshi border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white cursor-pointer hover:bg-gray-50 dark:hover:bg-[#2a2a2a] disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={!clientId.trim() || !clientSecret.trim() || submitting}
            className="px-3 py-1.5 rounded-lg text-xs font-medium font-family-satoshi bg-black dark:bg-white text-white dark:text-black cursor-pointer hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {submitting ? <span className="shimmer-invert">Saving</span> : 'Save & Connect'}
          </button>
        </div>
      </div>
    </>
  );
};

export default memo(GoogleConnectModal);
