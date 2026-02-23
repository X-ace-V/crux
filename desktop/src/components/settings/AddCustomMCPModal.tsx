import { useState, useEffect, useCallback } from "react";
import { addCustomMCPApi } from "../../api/coworkApi";

interface AddCustomMCPModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAdded: () => void;
}

const AddCustomMCPModal = ({ isOpen, onClose, onAdded }: AddCustomMCPModalProps) => {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [isAdding, setIsAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reset form when modal opens
  useEffect(() => {
    if (isOpen) {
      setName("");
      setUrl("");
      setClientId("");
      setClientSecret("");
      setShowAdvanced(false);
      setError(null);
    }
  }, [isOpen]);

  // Close on Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  const handleAdd = useCallback(async () => {
    if (!name.trim() || !url.trim()) return;

    try {
      setError(null);
      setIsAdding(true);
      await addCustomMCPApi({
        name: name.trim(),
        url: url.trim(),
        clientId: clientId.trim() || undefined,
        clientSecret: clientSecret.trim() || undefined,
      });
      onAdded();
      onClose();
    } catch (err: any) {
      setError(err?.message || "Failed to add custom connector");
    } finally {
      setIsAdding(false);
    }
  }, [name, url, clientId, clientSecret, onAdded, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      onClick={onClose}
    >
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/60" />

      {/* Modal */}
      <div
        className="relative w-full max-w-md mx-4 rounded-2xl bg-light-bg dark:bg-dark-input border border-light-sidebar-stroke dark:border-dark-sidebar-stroke p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="mb-5">
          <div className="flex items-center gap-2 mb-1">
            <h2 className="text-lg font-semibold text-light-text-primary dark:text-white font-family-satoshi">
              Add custom connector
            </h2>
          </div>
          <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
            Connect Crux to your data and tools.
          </p>
        </div>

        {/* Error */}
        {error && (
          <div className="mb-4 p-3 bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 rounded-lg text-sm font-family-satoshi">
            {error}
          </div>
        )}

        {/* Form */}
        <div className="space-y-4">
          <input
            type="text"
            placeholder="Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
            className="w-full px-4 py-3 rounded-xl border border-light-sidebar-stroke dark:border-dark-sidebar-stroke bg-white dark:bg-[#2a2a2a] text-sm text-light-text-primary dark:text-white font-family-satoshi placeholder:text-light-text-secondary dark:placeholder:text-dark-text-secondary focus:outline-none focus:ring-1 focus:ring-light-sidebar-stroke dark:focus:ring-dark-sidebar-stroke"
          />
          <input
            type="text"
            placeholder="Remote MCP server URL"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            className="w-full px-4 py-3 rounded-xl border border-light-sidebar-stroke dark:border-dark-sidebar-stroke bg-white dark:bg-[#2a2a2a] text-sm text-light-text-primary dark:text-white font-family-satoshi placeholder:text-light-text-secondary dark:placeholder:text-dark-text-secondary focus:outline-none focus:ring-1 focus:ring-light-sidebar-stroke dark:focus:ring-dark-sidebar-stroke"
          />

          {/* Advanced settings toggle */}
          <button
            onClick={() => setShowAdvanced(!showAdvanced)}
            className="flex items-center gap-1.5 text-sm text-light-text-secondary dark:text-dark-text-secondary hover:text-light-text-primary dark:hover:text-white font-family-satoshi cursor-pointer transition-colors"
          >
            <svg
              className={`w-3.5 h-3.5 transition-transform ${showAdvanced ? "rotate-180" : ""}`}
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
            </svg>
            Advanced settings
          </button>

          {showAdvanced && (
            <div className="space-y-4">
              <input
                type="text"
                placeholder="OAuth Client ID (optional)"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                className="w-full px-4 py-3 rounded-xl border border-light-sidebar-stroke dark:border-dark-sidebar-stroke bg-white dark:bg-[#2a2a2a] text-sm text-light-text-primary dark:text-white font-family-satoshi placeholder:text-light-text-secondary dark:placeholder:text-dark-text-secondary focus:outline-none focus:ring-1 focus:ring-light-sidebar-stroke dark:focus:ring-dark-sidebar-stroke"
              />
              <input
                type="password"
                placeholder="OAuth Client Secret (optional)"
                value={clientSecret}
                onChange={(e) => setClientSecret(e.target.value)}
                className="w-full px-4 py-3 rounded-xl border border-light-sidebar-stroke dark:border-dark-sidebar-stroke bg-white dark:bg-[#2a2a2a] text-sm text-light-text-primary dark:text-white font-family-satoshi placeholder:text-light-text-secondary dark:placeholder:text-dark-text-secondary focus:outline-none focus:ring-1 focus:ring-light-sidebar-stroke dark:focus:ring-dark-sidebar-stroke"
              />
            </div>
          )}

          {/* Disclaimer */}
          <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi leading-relaxed">
            Only use connectors from developers you trust. Crux does not control
            which tools developers make available and cannot verify that they
            will work as intended or that they won't change.
          </p>
        </div>

        {/* Actions */}
        <div className="flex justify-end gap-3 mt-6">
          <button
            onClick={onClose}
            className="px-5 py-2.5 rounded-xl text-sm font-medium border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-gray-50 dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors font-family-satoshi"
          >
            Cancel
          </button>
          <button
            onClick={handleAdd}
            disabled={isAdding || !name.trim() || !url.trim()}
            className="px-5 py-2.5 rounded-xl text-sm font-medium bg-black dark:bg-white text-white dark:text-black hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors font-family-satoshi"
          >
            {isAdding ? "Adding..." : "Add"}
          </button>
        </div>
      </div>
    </div>
  );
};

export default AddCustomMCPModal;
