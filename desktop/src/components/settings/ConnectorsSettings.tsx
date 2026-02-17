import { useState, useEffect, useCallback } from "react";
import { useTheme } from "../../context/ThemeContext";
import NotionIcon from "../../assets/notion-white.svg";
import NotionDarkIcon from "../../assets/notion-black.svg";
import GithubIcon from "../../assets/github.svg";
import GithubDarkIcon from "../../assets/github-dark.svg";
import Context7 from "../../assets/context7.svg";
import {
  fetchAllMCPs,
  getMCPAuthUrl,
  connectMCP,
  disconnectMCP,
} from "../../api/coworkApi";
import type { MCPFullInfo } from "../../types/cowork";

// Icon config for each MCP (backend doesn't provide icons)
const MCP_ICONS: Record<string, { icon: string; iconDark?: string }> = {
  github: { icon: GithubIcon, iconDark: GithubDarkIcon },
  notion: { icon: NotionDarkIcon, iconDark: NotionIcon },
  context7: { icon: Context7 },
};

const ConnectorsSettings = () => {
  const { theme } = useTheme();
  const isDark = theme === "dark";

  const [mcps, setMcps] = useState<MCPFullInfo[]>([]);
  const [connectingService, setConnectingService] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // --- Fetch MCPs on mount ---
  const loadMCPs = useCallback(async () => {
    try {
      setError(null);
      const data = await fetchAllMCPs();
      setMcps(data);
    } catch (err) {
      setError("Failed to load connectors");
      console.error("[Connectors] Load error:", err);
    }
  }, []);

  useEffect(() => {
    loadMCPs();
  }, [loadMCPs]);

  // --- Connect handler (handles different auth types) ---
  const handleConnect = async (mcp: MCPFullInfo) => {
    try {
      setError(null);
      setConnectingService(mcp.id);

      if (mcp.authType === "none") {
        // No auth needed - just connect
        await connectMCP(mcp.id);
        await loadMCPs();
        return;
      }

      if (mcp.authType === "opencode_oauth") {
        // OpenCode handles OAuth - backend opens browser
        await getMCPAuthUrl(mcp.id);
        await connectMCP(mcp.id);
        await loadMCPs();
        return;
      }

      if (mcp.authType === "custom_oauth") {
        // Custom OAuth - get URL and open popup
        const authResponse = await getMCPAuthUrl(mcp.id);

        if (!authResponse.url) {
          throw new Error("No auth URL returned");
        }

        // Open OAuth popup
        if (window.electronAPI?.openOAuthWindow) {
          // Electron: use native OAuth window
          const result = await window.electronAPI.openOAuthWindow(authResponse.url);
          if (result.success) {
            await connectMCP(mcp.id);
            await loadMCPs();
          }
        } else {
          // Browser: open popup and poll for close
          const width = 600;
          const height = 700;
          const left = window.screenX + (window.outerWidth - width) / 2;
          const top = window.screenY + (window.outerHeight - height) / 2;

          const popup = window.open(
            authResponse.url,
            `${mcp.id}-oauth`,
            `width=${width},height=${height},left=${left},top=${top},popup=yes`
          );

          if (popup) {
            // Poll for popup close
            await new Promise<void>((resolve) => {
              const pollTimer = setInterval(() => {
                if (popup.closed) {
                  clearInterval(pollTimer);
                  resolve();
                }
              }, 500);
            });

            // After popup closes, try to connect and refresh
            await connectMCP(mcp.id);
            await loadMCPs();
          }
        }
        return;
      }

      // Fallback: unknown auth type, try direct connect
      await connectMCP(mcp.id);
      await loadMCPs();
    } catch (err) {
      setError(`Failed to connect ${mcp.name}`);
      console.error("[Connectors] Connect error:", err);
    } finally {
      setConnectingService(null);
    }
  };

  // --- Disconnect handler ---
  const handleDisconnect = async (mcp: MCPFullInfo) => {
    try {
      setError(null);
      await disconnectMCP(mcp.id);
      await loadMCPs();
    } catch (err) {
      setError(`Failed to disconnect ${mcp.name}`);
      console.error("[Connectors] Disconnect error:", err);
    }
  };

  // --- Get icon for MCP ---
  const getIcon = (mcpId: string) => {
    const icons = MCP_ICONS[mcpId];
    if (!icons) return null;
    return isDark && icons.iconDark ? icons.iconDark : icons.icon;
  };

  return (
    <div>
      {/* Header */}
      <div className="mb-6">
        <h2 className="text-md font-semibold text-light-text-primary dark:text-white font-family-satoshi mb-2">
          Connectors
        </h2>
        <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
          Allow Crux to reference other apps and services for more context.
        </p>
      </div>

      {/* Error Message */}
      {error && (
        <div className="mb-4 p-3 bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 rounded-lg text-sm">
          {error}
        </div>
      )}

      {/* Connectors List */}
      <div className="flex flex-col gap-4">
        {mcps.map((mcp) => {
          const icon = getIcon(mcp.id);
          const isConnecting = connectingService === mcp.id;

          // Skip MCPs without icons (not configured in frontend)
          if (!icon) return null;

          return (
            <div
              key={mcp.id}
              className="flex items-center justify-between py-3"
            >
              {/* Left: Icon and Name */}
              <div className="flex items-center gap-4">
                <div className="w-10 h-10 rounded-lg flex items-center justify-center bg-white dark:bg-[#2a2a2a] shadow-md dark:shadow-none">
                  <img
                    src={icon}
                    alt={mcp.name}
                    className="w-6 h-6"
                  />
                </div>
                <div className="flex flex-col">
                  <span className="text-sm font-family-satoshi font-medium text-light-text-primary dark:text-white">
                    {mcp.name}
                  </span>
                </div>
              </div>

              {/* Right: Connect/Disconnect Button */}
              <button
                onClick={() =>
                  mcp.connected
                    ? handleDisconnect(mcp)
                    : handleConnect(mcp)
                }
                disabled={isConnecting}
                className={`
                  px-5 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer
                  disabled:opacity-50 disabled:cursor-not-allowed
                  ${
                    mcp.connected
                      ? "bg-red-500 hover:bg-red-600 text-white"
                      : "bg-black dark:bg-white text-white dark:text-black hover:opacity-90"
                  }
                `}
              >
                {isConnecting
                  ? "Connecting..."
                  : mcp.connected
                  ? "Disconnect"
                  : "Connect"}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default ConnectorsSettings;
