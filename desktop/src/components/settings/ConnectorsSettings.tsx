import { useState, useEffect, useCallback } from "react";
import { useTheme } from "../../context/ThemeContext";
import NotionIcon from "../../assets/notion-white.svg";
import NotionDarkIcon from "../../assets/notion-black.svg";
import GithubIcon from "../../assets/github.svg";
import GithubDarkIcon from "../../assets/github-dark.svg";
import CalendarIcon from "../../assets/calendar.svg";
import {
  fetchConnectors,
  getOAuthUrl,
  disconnectService,
  authMCP,
} from "../../api/coworkApi";
import type { ConnectorStatus } from "../../types/cowork";

interface ConnectorConfig {
  id: string;
  name: string;
  icon: string;
  iconDark?: string;
  authType: 'oauth' | 'mcp-auth';
}

const CONNECTOR_CONFIGS: ConnectorConfig[] = [
  { id: "github", name: "GitHub", icon: GithubIcon, iconDark: GithubDarkIcon, authType: 'oauth' },
  { id: "notion", name: "Notion", icon: NotionDarkIcon, iconDark: NotionIcon, authType: 'mcp-auth' },
  { id: "calendar", name: "Google Calendar", icon: CalendarIcon, authType: 'oauth' },
];

const ConnectorsSettings = () => {
  const { theme } = useTheme();
  const isDark = theme === "dark";

  const [connectors, setConnectors] = useState<ConnectorStatus[]>([]);
  const [connectingService, setConnectingService] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // --- Fetch connectors on mount ---
  const loadConnectors = useCallback(async () => {
    try {
      setError(null);
      const data = await fetchConnectors();
      setConnectors(data);
    } catch (err) {
      setError("Failed to load connectors");
      console.error("[Connectors] Load error:", err);
    }
  }, []);

  useEffect(() => {
    loadConnectors();
  }, [loadConnectors]);

  // --- Listen for OAuth callback messages ---
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.data?.type === "oauth-callback") {
        console.log("[Connectors] OAuth callback received:", event.data);
        // Refresh connectors list
        loadConnectors();
        setConnectingService(null);
      }
    };

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [loadConnectors]);

  // --- Connect handler ---
  const handleConnect = async (serviceId: string) => {
    const config = CONNECTOR_CONFIGS.find((c) => c.id === serviceId);
    if (!config) return;

    try {
      setError(null);
      setConnectingService(serviceId);

      // MCP auth flow (Notion) - backend opens browser
      if (config.authType === 'mcp-auth') {
        await authMCP(serviceId);
        await loadConnectors();
        setConnectingService(null);
        return;
      }

      // OAuth flow (GitHub, Calendar) - frontend opens popup
      const url = await getOAuthUrl(serviceId);

      if (window.electronAPI?.openOAuthWindow) {
        const result = await window.electronAPI.openOAuthWindow(url);

        if (result.success) {
          await loadConnectors();
        }
        setConnectingService(null);
      } else {
        const width = 600;
        const height = 700;
        const left = window.screenX + (window.outerWidth - width) / 2;
        const top = window.screenY + (window.outerHeight - height) / 2;

        const popup = window.open(
          url,
          `${serviceId}-oauth`,
          `width=${width},height=${height},left=${left},top=${top},popup=yes`
        );

        if (popup) {
          const pollTimer = setInterval(() => {
            if (popup.closed) {
              clearInterval(pollTimer);
              loadConnectors();
              setConnectingService(null);
            }
          }, 500);
        }
      }
    } catch (err) {
      setError(`Failed to connect ${serviceId}`);
      setConnectingService(null);
      console.error("[Connectors] Connect error:", err);
    }
  };

  // --- Disconnect handler ---
  const handleDisconnect = async (serviceId: string) => {
    try {
      setError(null);
      await disconnectService(serviceId);
      await loadConnectors();
    } catch (err) {
      setError(`Failed to disconnect ${serviceId}`);
      console.error("[Connectors] Disconnect error:", err);
    }
  };

  // --- Merge config with status ---
  const getConnectorData = (config: ConnectorConfig) => {
    const status = connectors.find((c) => c.id === config.id);
    return {
      ...config,
      connected: status?.connected ?? false,
      accountEmail: status?.accountEmail,
    };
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
        {CONNECTOR_CONFIGS.map((config) => {
          const connector = getConnectorData(config);
          const isConnecting = connectingService === config.id;

          return (
            <div
              key={connector.id}
              className="flex items-center justify-between py-3"
            >
              {/* Left: Icon and Name */}
              <div className="flex items-center gap-4">
                <div className="w-10 h-10 rounded-lg flex items-center justify-center bg-white dark:bg-[#2a2a2a] shadow-md dark:shadow-none">
                  <img
                    src={isDark && connector.iconDark ? connector.iconDark : connector.icon}
                    alt={connector.name}
                    className="w-6 h-6"
                  />
                </div>
                <div className="flex flex-col">
                  <span className="text-sm font-family-satoshi font-medium text-light-text-primary dark:text-white">
                    {connector.name}
                  </span>
                  {connector.connected && connector.accountEmail && (
                    <span className="text-xs text-light-text-secondary dark:text-dark-text-secondary">
                      {connector.accountEmail}
                    </span>
                  )}
                </div>
              </div>

              {/* Right: Connect/Disconnect Button */}
              <button
                onClick={() =>
                  connector.connected
                    ? handleDisconnect(connector.id)
                    : handleConnect(connector.id)
                }
                disabled={isConnecting}
                className={`
                  px-5 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer
                  disabled:opacity-50 disabled:cursor-not-allowed
                  ${
                    connector.connected
                      ? "bg-red-500 hover:bg-red-600 text-white"
                      : "bg-black dark:bg-white text-white dark:text-black hover:opacity-90"
                  }
                `}
              >
                {isConnecting
                  ? "Connecting..."
                  : connector.connected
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