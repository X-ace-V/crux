/**
 * Modal for adding a custom Crux plugin. A plugin can be supplied as an npm
 * package, a local file path, or pasted code. Plugins load when a session starts,
 * so a newly added plugin only applies to sessions opened afterwards.
 */

import { useState, useEffect, useCallback, memo } from "react";
import { addCustomPluginApi, updateCustomPluginApi } from "../../api/workspaceApi";
import { classifyError, extractErrorMessage } from "../../utils/errors";
import type { CustomPluginSourceType } from "../../types/workspace";
import PluginCodeEditor from "./PluginCodeEditor";
import PluginErrorNotice from "./PluginErrorNotice";

interface AddCustomPluginModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAdded: () => void;
}

const SOURCE_OPTIONS: { value: CustomPluginSourceType; label: string }[] = [
  { value: "npm", label: "npm package" },
  { value: "path", label: "Local file" },
  { value: "code", label: "Paste code" },
];

const CODE_PLACEHOLDER = `import type { Plugin } from "@opencode-ai/plugin"

export const MyPlugin: Plugin = async ({ project, client, $ }) => ({
  "tool.execute.before": async (input, output) => {
    // your logic here
  },
})`;

const AddCustomPluginModal = ({ isOpen, onClose, onAdded }: AddCustomPluginModalProps) => {
  const [name, setName] = useState("");
  const [sourceType, setSourceType] = useState<CustomPluginSourceType>("npm");
  const [sourceText, setSourceText] = useState(""); // npm package name or file path
  const [code, setCode] = useState("");

  const [isAdding, setIsAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set once the plugin is created. If it was created but did not load, the modal
  // stays open; re-saving then updates the same plugin instead of adding a
  // duplicate (which would fail with an "already exists" error).
  const [createdId, setCreatedId] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setName("");
      setSourceType("npm");
      setSourceText("");
      setCode("");
      setError(null);
      setCreatedId(null);
    }
  }, [isOpen]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  const canAdd =
    name.trim() && (sourceType === "code" ? code.trim() : sourceText.trim());

  const handleAdd = useCallback(async () => {
    if (!canAdd) return;
    try {
      setError(null);
      setIsAdding(true);
      const payload = {
        name: name.trim(),
        sourceType,
        source: sourceType === "code" ? undefined : sourceText.trim(),
        code: sourceType === "code" ? code : undefined,
      };
      // First submit adds; a re-submit after a load failure updates the same plugin.
      const plugin = createdId
        ? await updateCustomPluginApi(createdId, payload)
        : await addCustomPluginApi(payload);
      setCreatedId(plugin.id);

      if (plugin.status === "error") {
        // Saved, but it will not load. Show the reason and keep the modal open so
        // the user can fix it; the list behind refreshes on close to show the badge.
        setError(plugin.statusMessage || "This plugin could not be loaded.");
        return;
      }
      onAdded();
      onClose();
    } catch (err: unknown) {
      setError(classifyError(extractErrorMessage(err, "Failed to add plugin")).message);
    } finally {
      setIsAdding(false);
    }
  }, [canAdd, name, sourceType, sourceText, code, createdId, onAdded, onClose]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" onClick={onClose}>
      <div className="absolute inset-0 bg-black/60" />

      <div
        className="glass-surface relative w-full max-w-lg mx-4 rounded-2xl bg-light-bg dark:bg-dark-input border border-light-sidebar-stroke dark:border-dark-sidebar-stroke p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-5">
          <h2 className="text-lg font-semibold text-light-text-primary dark:text-white font-family-satoshi mb-1">
            Add custom plugin
          </h2>
          <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
            Extend Crux with custom tools and behavior.
          </p>
        </div>

        {error && <PluginErrorNotice message={error} />}

        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-light-text-secondary dark:text-dark-text-secondary mb-1.5 font-family-satoshi">
              Plugin Name
            </label>
            <input
              type="text"
              placeholder="My Plugin"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
              className="w-full px-4 py-3 rounded-xl border border-light-sidebar-stroke dark:border-dark-sidebar-stroke bg-white dark:bg-[#2a2a2a] text-sm text-light-text-primary dark:text-white font-family-satoshi placeholder:text-light-text-secondary/50 dark:placeholder:text-dark-text-secondary/50 focus:outline-none focus:ring-1 focus:ring-light-sidebar-stroke dark:focus:ring-dark-sidebar-stroke"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-light-text-secondary dark:text-dark-text-secondary mb-1.5 font-family-satoshi">
              Source
            </label>
            <div className="flex rounded-lg border border-light-sidebar-stroke dark:border-dark-sidebar-stroke overflow-hidden">
              {SOURCE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  onClick={() => setSourceType(opt.value)}
                  className={`flex-1 py-2 text-sm font-medium font-family-satoshi cursor-pointer transition-colors ${
                    sourceType === opt.value
                      ? "bg-light-sidebar-stroke/30 dark:bg-dark-sidebar-stroke/30 text-light-text-primary dark:text-white"
                      : "text-light-text-secondary dark:text-dark-text-secondary hover:bg-light-sidebar-stroke/10 dark:hover:bg-dark-sidebar-stroke/10"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {sourceType === "npm" && (
            <div>
              <label className="block text-xs font-medium text-light-text-secondary dark:text-dark-text-secondary mb-1.5 font-family-satoshi">
                Package Name
              </label>
              <input
                type="text"
                placeholder="my-plugin or @org/plugin"
                value={sourceText}
                onChange={(e) => setSourceText(e.target.value)}
                className="w-full px-4 py-3 rounded-xl border border-light-sidebar-stroke dark:border-dark-sidebar-stroke bg-white dark:bg-[#2a2a2a] text-sm text-light-text-primary dark:text-white font-mono placeholder:text-light-text-secondary/50 dark:placeholder:text-dark-text-secondary/50 focus:outline-none focus:ring-1 focus:ring-light-sidebar-stroke dark:focus:ring-dark-sidebar-stroke"
              />
              <p className="mt-2 text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi leading-relaxed">
                Installed automatically when a session starts.
              </p>
            </div>
          )}

          {sourceType === "path" && (
            <div>
              <label className="block text-xs font-medium text-light-text-secondary dark:text-dark-text-secondary mb-1.5 font-family-satoshi">
                File Path
              </label>
              <input
                type="text"
                placeholder="C:\\plugins\\my-plugin.ts"
                value={sourceText}
                onChange={(e) => setSourceText(e.target.value)}
                className="w-full px-4 py-3 rounded-xl border border-light-sidebar-stroke dark:border-dark-sidebar-stroke bg-white dark:bg-[#2a2a2a] text-sm text-light-text-primary dark:text-white font-mono placeholder:text-light-text-secondary/50 dark:placeholder:text-dark-text-secondary/50 focus:outline-none focus:ring-1 focus:ring-light-sidebar-stroke dark:focus:ring-dark-sidebar-stroke"
              />
              <p className="mt-2 text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi leading-relaxed">
                Point to a .js or .ts plugin file on this device.
              </p>
            </div>
          )}

          {sourceType === "code" && (
            <div>
              <label className="block text-xs font-medium text-light-text-secondary dark:text-dark-text-secondary mb-1.5 font-family-satoshi">
                Plugin Code
              </label>
              <PluginCodeEditor value={code} onChange={setCode} placeholder={CODE_PLACEHOLDER} />
            </div>
          )}

          <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/20">
            <svg className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4.5c-.77-.833-2.694-.833-3.464 0L3.34 16.5c-.77.833.192 2.5 1.732 2.5z" />
            </svg>
            <p className="text-xs text-amber-700 dark:text-amber-400 font-family-satoshi leading-relaxed">
              Plugins run code on your device with full access. Only add plugins you wrote
              or from a source you trust.
            </p>
          </div>
        </div>

        <div className="flex justify-end gap-3 mt-6">
          <button
            onClick={onClose}
            className="px-5 py-2.5 rounded-xl text-sm font-medium border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-gray-50 dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors font-family-satoshi"
          >
            Cancel
          </button>
          <button
            onClick={handleAdd}
            disabled={isAdding || !canAdd}
            className="px-5 py-2.5 rounded-xl text-sm font-medium bg-black dark:bg-white text-white dark:text-black hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors font-family-satoshi"
          >
            {isAdding ? <span className="shimmer-invert">Adding</span> : "Add"}
          </button>
        </div>
      </div>
    </div>
  );
};

export default memo(AddCustomPluginModal);
