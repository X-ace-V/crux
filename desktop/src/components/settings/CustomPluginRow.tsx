/** Single row for a user-added custom plugin: shows its source, edit, and delete. */

import { useState, useRef, useEffect, memo } from "react";
import { useTheme } from "../../context/ThemeContext";
import { deleteCustomPluginApi, updateCustomPluginApi } from "../../api/workspaceApi";
import { classifyError, extractErrorMessage } from "../../utils/errors";
import type { CustomPluginConfig } from "../../types/workspace";
import McpIdenticon from "../common/McpIdenticon";
import FadeClip from "../common/FadeClip";
import useIsMobile from "../../hooks/useIsMobile";
import PluginErrorDetailsModal from "./PluginErrorDetailsModal";

interface CustomPluginRowProps {
  plugin: CustomPluginConfig;
  onEdit: (plugin: CustomPluginConfig) => void;
  onRefresh: () => void;
  onDeleted: (name: string) => void;
  onError: (message: string) => void;
}

const SOURCE_LABELS: Record<CustomPluginConfig["sourceType"], string> = {
  npm: "npm",
  path: "Local file",
  code: "Code",
};

// Human-readable subtitle for the row.
const describeSource = (plugin: CustomPluginConfig): string => {
  if (plugin.sourceType === "npm") return plugin.source;
  if (plugin.sourceType === "code") return "Pasted code";
  // Local file: show just the file name to keep the row tidy.
  const parts = plugin.source.split(/[\\/]/);
  return parts[parts.length - 1] || plugin.source;
};

const CustomPluginRow = ({ plugin, onEdit, onRefresh, onDeleted, onError }: CustomPluginRowProps) => {
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const isMobile = useIsMobile();
  const [isDeleting, setIsDeleting] = useState(false);
  const [isToggling, setIsToggling] = useState(false);
  const [showDetails, setShowDetails] = useState(false);

  // Undefined means enabled (plugins added before this feature existed).
  const enabled = plugin.enabled !== false;

  // Only offer "See details" when the reason is actually clamped (more than two
  // lines), so a short reason just shows inline.
  const [isClamped, setIsClamped] = useState(false);
  const msgRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = msgRef.current;
    if (!el) {
      setIsClamped(false);
      return;
    }
    const check = () => setIsClamped(el.scrollHeight > el.clientHeight + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [plugin.statusMessage, plugin.status]);

  const handleToggle = async () => {
    try {
      setIsToggling(true);
      await updateCustomPluginApi(plugin.id, { enabled: !enabled });
      onRefresh();
    } catch (err: unknown) {
      const extracted = extractErrorMessage(err, `Failed to update ${plugin.name}`);
      onError(classifyError(extracted).message || extracted);
    } finally {
      setIsToggling(false);
    }
  };

  const handleDelete = async () => {
    try {
      setIsDeleting(true);
      await deleteCustomPluginApi(plugin.id);
      onDeleted(plugin.name);
      onRefresh();
    } catch (err: unknown) {
      const extracted = extractErrorMessage(err, `Failed to delete ${plugin.name}`);
      onError(classifyError(extracted).message || extracted);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <>
    <div className={`py-3 ${isMobile ? "flex flex-col gap-3" : "flex items-center justify-between"}`}>
      <div className={`flex items-center gap-4 ${enabled ? "" : "opacity-50"}`}>
        <div
          className="w-10 h-10 rounded-lg overflow-hidden flex items-center justify-center shrink-0"
          style={{
            backgroundColor: isDark ? "#1e1e1e" : "#ffffff",
            boxShadow: !isDark ? "0 1px 4px rgba(0,0,0,0.10)" : undefined,
          }}
        >
          <McpIdenticon seed={plugin.id || plugin.name} size={40} padding={0.2} className="w-full h-full" />
        </div>
        <div className="flex flex-col min-w-0">
          <span className="flex items-center gap-2 min-w-0">
            <FadeClip className="text-sm font-family-satoshi font-medium text-light-text-primary dark:text-white flex-1 min-w-0">
              {plugin.name}
            </FadeClip>
            <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium font-family-satoshi bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-400">
              {SOURCE_LABELS[plugin.sourceType]}
            </span>
            {!enabled && (
              <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium font-family-satoshi bg-gray-200 text-gray-600 dark:bg-white/10 dark:text-dark-text-secondary">
                Disabled
              </span>
            )}
            {enabled && plugin.status === "error" && (
              <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium font-family-satoshi bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-400">
                Not loading
              </span>
            )}
          </span>
          {enabled && plugin.status === "error" && plugin.statusMessage ? (
            <span className="flex flex-col items-start gap-0.5 min-w-0">
              <span
                ref={msgRef}
                className="text-xs text-red-600 dark:text-red-400 font-family-satoshi leading-snug line-clamp-2"
              >
                {plugin.statusMessage}
              </span>
              {isClamped && (
                <button
                  type="button"
                  onClick={() => setShowDetails(true)}
                  className="text-xs font-medium text-red-600 dark:text-red-400 underline underline-offset-2 hover:opacity-80 cursor-pointer"
                >
                  See details
                </button>
              )}
            </span>
          ) : (
            <span className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi truncate">
              {describeSource(plugin)}
            </span>
          )}
        </div>
      </div>

      <div className={`flex items-center gap-3 ${isMobile ? "pl-14" : ""}`}>
        <button
          onClick={handleToggle}
          disabled={isToggling}
          className={`px-4 py-1.5 rounded-lg text-xs font-medium border disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors font-family-satoshi ${
            enabled
              ? "border-red-500 text-red-500 hover:bg-red-100 dark:hover:bg-red-500/10"
              : "border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-[#e0e0e0] dark:hover:bg-[#2a2a2a]"
          }`}
        >
          {isToggling ? (
            <span className={enabled ? "shimmer-red" : "shimmer-invert"}>
              {enabled ? "Disabling" : "Enabling"}
            </span>
          ) : enabled ? (
            "Disable"
          ) : (
            "Enable"
          )}
        </button>
        <button
          onClick={() => onEdit(plugin)}
          className="px-4 py-1.5 rounded-lg text-xs font-medium border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-[#e0e0e0] dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors font-family-satoshi"
        >
          Edit
        </button>
        <button
          onClick={handleDelete}
          disabled={isDeleting}
          className="px-4 py-1.5 rounded-lg text-xs font-medium border border-red-500 text-red-500 hover:bg-red-100 dark:hover:bg-red-500/10 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors font-family-satoshi"
        >
          {isDeleting ? <span className="shimmer-red">Deleting</span> : "Delete"}
        </button>
      </div>
    </div>

    {showDetails && plugin.statusMessage && (
      <PluginErrorDetailsModal message={plugin.statusMessage} onClose={() => setShowDetails(false)} />
    )}
    </>
  );
};

export default memo(CustomPluginRow);
