/** Single row for a user-added custom MCP — shows connection status, tool count, edit, and delete. */

import { useState, memo} from "react";
import { useTheme } from "../../context/ThemeContext";
import { deleteCustomMCPApi } from "../../api/workspaceApi";
import { classifyError, extractErrorMessage } from "../../utils/errors";
import type { MCPFullInfo, MCPStatusItem } from "../../types/workspace";
import McpIdenticon from "../common/McpIdenticon";
import FadeClip from "../common/FadeClip";
import useIsMobile from "../../hooks/useIsMobile";

interface CustomMCPRowProps {
  mcp: MCPFullInfo;
  status?: MCPStatusItem;
  onEdit: (mcp: MCPFullInfo) => void;
  onConnect: (mcp: MCPFullInfo) => void;
  connecting: boolean;
  onRefresh: () => void;
  onError: (message: string) => void;
}

const CustomMCPRow = ({ mcp, status, onEdit, onConnect, connecting, onRefresh, onError }: CustomMCPRowProps) => {
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const isMobile = useIsMobile();
  const [isDeleting, setIsDeleting] = useState(false);

  // SDK returns { status: "connected" } (string) but MCPStatusItem expects { connected: boolean, tools: number }
  // Use mcp.connected (from connectors.json) as the reliable source, with SDK status as supplement
  const isConnected = mcp.connected || status?.connected || (status as any)?.status === "connected";
  const toolCount = status?.tools ?? (status as any)?.toolCount ?? 0;

  const handleDelete = async () => {
    try {
      setIsDeleting(true);
      await deleteCustomMCPApi(mcp.id);
      onRefresh();
    } catch (err: unknown) {
      const extracted = extractErrorMessage(err, `Failed to delete ${mcp.name}`);
      onError(classifyError(extracted).message || extracted);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className={`py-3 ${isMobile ? 'flex flex-col gap-3' : 'flex items-center justify-between'}`}>
      <div className="flex items-center gap-4">
        <div
          className="w-10 h-10 rounded-lg overflow-hidden flex items-center justify-center shrink-0"
          style={{
            backgroundColor: isDark ? '#1e1e1e' : '#ffffff',
            boxShadow: !isDark ? '0 1px 4px rgba(0,0,0,0.10)' : undefined,
          }}
        >
          <McpIdenticon seed={mcp.id || mcp.name} size={40} padding={0.2} className="w-full h-full" />
        </div>
        <div className="flex flex-col min-w-0">
          <span className="flex items-center gap-2 min-w-0">
            <FadeClip className="text-sm font-family-satoshi font-medium text-light-text-primary dark:text-white flex-1 min-w-0">
              {mcp.name}
            </FadeClip>
          </span>
          <span className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
            {mcp.secretsLocked
              ? "Saved headers can't be decrypted. Edit to enter them again."
              : isConnected
                ? toolCount > 0 ? `${toolCount} tools available` : "Connected"
                : "Not connected"}
          </span>
        </div>
      </div>

      <div className={`flex items-center gap-3 ${isMobile ? 'pl-14' : ''}`}>
        <span className="flex items-center gap-1.5 text-xs font-family-satoshi">
          <span
            className={`w-2 h-2 rounded-full ${
              isConnected ? "bg-green-500" : "bg-gray-400"
            }`}
          />
          <span
            className={
              isConnected
                ? "text-green-600 dark:text-green-400"
                : "text-light-text-secondary dark:text-dark-text-secondary"
            }
          >
            {isConnected ? "Running" : "Stopped"}
          </span>
        </span>
        {!isConnected && mcp.authType === "oauth" && (
          <button
            onClick={() => onConnect(mcp)}
            disabled={connecting}
            className="px-4 py-1.5 rounded-lg text-xs font-medium border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-[#e0e0e0] dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors font-family-satoshi"
          >
            {connecting ? "Signing in..." : "Sign in"}
          </button>
        )}
        <button
          onClick={() => onEdit(mcp)}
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
  );
};

export default memo(CustomMCPRow);
