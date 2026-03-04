import { useState, useEffect, useCallback } from "react";
import { useTheme } from "../../context/ThemeContext";
import NotionIcon from "../../assets/notion-white.svg";
import NotionDarkIcon from "../../assets/notion-black.svg";
import GithubIcon from "../../assets/github.svg";
import GithubDarkIcon from "../../assets/github-dark.svg";
import Context7 from "../../assets/context7.svg";
import CanvaIcon from "../../assets/canva.svg";
import GoogleIcon from "../../assets/google.svg";
import ExcalidrawIcon from "../../assets/Excalidraw.svg";
import WebWhite from "../../assets/web-white.svg";
import WebBlack from "../../assets/web-black.svg";
import { fetchAllMCPs, connectMCP, disconnectMCP } from "../../api/coworkApi";
import type { MCPFullInfo } from "../../types/cowork";
import AddCustomMCPModal from "./AddCustomMCPModal";
import EditCustomMCPModal from "./EditCustomMCPModal";
import CustomMCPRow from "./CustomMCPRow";

// Icon config for built-in MCPs
const MCP_ICONS: Record<string, { icon: string; iconDark?: string }> = {
  github: { icon: GithubIcon, iconDark: GithubDarkIcon },
  notion: { icon: NotionDarkIcon, iconDark: NotionIcon },
  context7: { icon: Context7 },
  canva: { icon: CanvaIcon },
  gmail: { icon: GoogleIcon },
  excalidraw: { icon: ExcalidrawIcon },
};

const ConnectorsSettings = () => {
  const { theme } = useTheme();
  const isDark = theme === "dark";

  const [mcps, setMcps] = useState<MCPFullInfo[]>([]);
  const [error, setError] = useState<string | null>(null);

  // Connect/disconnect state
  const [connectingId, setConnectingId] = useState<string | null>(null);

  // Modal state
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingMcp, setEditingMcp] = useState<MCPFullInfo | null>(null);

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

  // --- Get icon for MCP (falls back to web icon) ---
  const getIcon = (mcpId: string) => {
    const icons = MCP_ICONS[mcpId];
    if (!icons) return isDark ? WebWhite : WebBlack;
    return isDark && icons.iconDark ? icons.iconDark : icons.icon;
  };

  // --- Connect / Disconnect a built-in MCP ---
  const handleToggleConnect = async (mcp: MCPFullInfo) => {
    try {
      setConnectingId(mcp.id);
      setError(null);
      if (mcp.connected) {
        await disconnectMCP(mcp.id);
      } else {
        const result = await connectMCP(mcp.id);
        if (result.authUrl) {
          // OAuth required — open the auth flow in a new tab
          window.open(`http://localhost:3000${result.authUrl}`, '_blank');
          setConnectingId(null);
          return;
        }
      }
      await loadMCPs();
    } catch (err: any) {
      setError(err?.message || `Failed to ${mcp.connected ? "disconnect" : "connect"} ${mcp.name}`);
    } finally {
      setConnectingId(null);
    }
  };

  // Split MCPs
  const builtInMcps = mcps.filter((mcp) => !mcp.requiresExtension && !mcp.isCustom);
  const customMcps = mcps.filter((mcp) => mcp.isCustom);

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
        <div className="mb-4 p-3 bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 rounded-lg text-sm font-family-satoshi">
          {error}
        </div>
      )}

      {/* Built-in Connectors with Connect/Disconnect */}
      <div className="flex flex-col">
        {builtInMcps.map((mcp) => {
          const icon = getIcon(mcp.id);
          const isBusy = connectingId === mcp.id;

          return (
            <div key={mcp.id} className="flex items-center justify-between py-3">
              <div className="flex items-center gap-4">
                <div className="w-10 h-10 rounded-lg flex items-center justify-center bg-white dark:bg-dark-input">
                  <img src={icon} alt={mcp.name} className="w-6 h-6" />
                </div>
                <span className="text-sm font-family-satoshi font-medium text-light-text-primary dark:text-white">
                  {mcp.name}
                </span>
              </div>

              <button
                onClick={() => handleToggleConnect(mcp)}
                disabled={isBusy}
                className={`w-24 py-1.5 rounded-lg text-xs font-medium font-family-satoshi cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed border ${
                  mcp.connected
                    ? "border-red-500 text-red-500 hover:bg-red-100 dark:hover:bg-red-500/10"
                    : "border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-[#e0e0e0] dark:hover:bg-[#2a2a2a]"
                }`}
              >
                {isBusy ? "..." : mcp.connected ? "Disconnect" : "Connect"}
              </button>
            </div>
          );
        })}
      </div>

      {/* "Add custom connector" button */}
      <div className="mt-6">
        <button
          onClick={() => setShowAddModal(true)}
          className="px-4 py-2 rounded-xl text-sm font-medium border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-gray-50 dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors font-family-satoshi"
        >
          Add custom connector
        </button>
      </div>

      {/* Custom MCPs list (Edit + Delete only — connect via plus menu) */}
      {customMcps.length > 0 && (
        <div className="mt-4 flex flex-col">
          {customMcps.map((mcp) => (
            <CustomMCPRow
              key={mcp.id}
              mcp={mcp}
              onEdit={(m) => setEditingMcp(m)}
              onRefresh={loadMCPs}
              onError={(msg) => setError(msg)}
            />
          ))}
        </div>
      )}

      {/* Add Modal */}
      <AddCustomMCPModal
        isOpen={showAddModal}
        onClose={() => setShowAddModal(false)}
        onAdded={loadMCPs}
      />

      {/* Edit Modal */}
      <EditCustomMCPModal
        isOpen={!!editingMcp}
        mcp={editingMcp}
        onClose={() => setEditingMcp(null)}
        onUpdated={loadMCPs}
      />
    </div>
  );
};

export default ConnectorsSettings;
