/**
 * Modal for editing an existing custom plugin. Changes only take effect in
 * sessions started after saving, since Crux loads plugins at startup.
 */

import { useState, useEffect, useCallback, memo } from "react";
import { updateCustomPluginApi } from "../../api/workspaceApi";
import { classifyError, extractErrorMessage } from "../../utils/errors";
import type { CustomPluginConfig, CustomPluginSourceType } from "../../types/workspace";
import PluginCodeEditor from "./PluginCodeEditor";
import PluginErrorNotice from "./PluginErrorNotice";

interface EditCustomPluginModalProps {
  isOpen: boolean;
  plugin: CustomPluginConfig | null;
  onClose: () => void;
  onUpdated: () => void;
}

const SOURCE_OPTIONS: { value: CustomPluginSourceType; label: string }[] = [
  { value: "npm", label: "npm package" },
  { value: "path", label: "Local file" },
  { value: "code", label: "Paste code" },
];

const EditCustomPluginModal = ({ isOpen, plugin, onClose, onUpdated }: EditCustomPluginModalProps) => {
  const [name, setName] = useState("");
  const [sourceType, setSourceType] = useState<CustomPluginSourceType>("npm");
  const [sourceText, setSourceText] = useState("");
  const [code, setCode] = useState("");

  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Prefill from the plugin when the modal opens. For code plugins the stored
  // `source` is a backend file path, so the textarea is seeded from `code`.
  useEffect(() => {
    if (isOpen && plugin) {
      setName(plugin.name);
      setSourceType(plugin.sourceType);
      setSourceText(plugin.sourceType === "code" ? "" : plugin.source);
      setCode(plugin.code ?? "");
      setError(null);
    }
  }, [isOpen, plugin]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  const canSave =
    name.trim() && (sourceType === "code" ? code.trim() : sourceText.trim());

  const handleSave = useCallback(async () => {
    if (!plugin || !canSave) return;
    try {
      setError(null);
      setIsSaving(true);
      const updated = await updateCustomPluginApi(plugin.id, {
        name: name.trim(),
        sourceType,
        source: sourceType === "code" ? undefined : sourceText.trim(),
        code: sourceType === "code" ? code : undefined,
      });
      if (updated.status === "error") {
        // Saved, but it will not load. Show the reason and keep the modal open;
        // the list refreshes on close to show the badge.
        setError(updated.statusMessage || "This plugin could not be loaded.");
        return;
      }
      onUpdated();
      onClose();
    } catch (err: unknown) {
      setError(classifyError(extractErrorMessage(err, "Failed to update plugin")).message);
    } finally {
      setIsSaving(false);
    }
  }, [plugin, canSave, name, sourceType, sourceText, code, onUpdated, onClose]);

  if (!isOpen || !plugin) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" onClick={onClose}>
      <div className="absolute inset-0 bg-black/60" />

      <div
        className="glass-surface relative w-full max-w-lg mx-4 rounded-2xl bg-light-bg dark:bg-dark-input border border-light-sidebar-stroke dark:border-dark-sidebar-stroke p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-5">
          <h2 className="text-lg font-semibold text-light-text-primary dark:text-white font-family-satoshi mb-1">
            Edit plugin
          </h2>
          <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
            Saved changes apply to your next session.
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
            </div>
          )}

          {sourceType === "code" && (
            <div>
              <label className="block text-xs font-medium text-light-text-secondary dark:text-dark-text-secondary mb-1.5 font-family-satoshi">
                Plugin Code
              </label>
              <PluginCodeEditor value={code} onChange={setCode} />
            </div>
          )}
        </div>

        <div className="flex justify-end gap-3 mt-6">
          <button
            onClick={onClose}
            className="px-5 py-2.5 rounded-xl text-sm font-medium border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-gray-50 dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors font-family-satoshi"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={isSaving || !canSave}
            className="px-5 py-2.5 rounded-xl text-sm font-medium bg-black dark:bg-white text-white dark:text-black hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors font-family-satoshi"
          >
            {isSaving ? <span className="shimmer-invert">Saving</span> : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
};

export default memo(EditCustomPluginModal);
