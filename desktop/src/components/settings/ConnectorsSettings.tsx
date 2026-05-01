/**
 * Connectors hub — manages built-in MCPs, user-added custom MCPs,
 * and messaging channel integrations (WhatsApp, Telegram, Discord).
 */

import { useState, useEffect, useCallback, useRef, memo} from "react";
import { useTheme } from "../../context/ThemeContext";
import { classifyError, extractErrorMessage } from "../../utils/errors";
import NotionIcon from "../../assets/notion-white.svg";
import NotionDarkIcon from "../../assets/notion-black.svg";
import GithubIcon from "../../assets/github.svg";
import GithubDarkIcon from "../../assets/github-dark.svg";
import Context7 from "../../assets/context7.svg";
import CanvaIcon from "../../assets/canva.svg";
import GoogleIcon from "../../assets/google.svg";
import ExcalidrawIcon from "../../assets/Excalidraw.svg";
import StitchIcon from "../../assets/stitch.svg";
import FramerIcon from "../../assets/framer.svg";
import FramerDarkIcon from "../../assets/framer-dark.svg";
import RemotionIcon from "../../assets/remotion.png";
import WebWhite from "../../assets/web-white.svg";
import WebBlack from "../../assets/web-black.svg";
import WhatsAppIcon from "../../assets/whatsapp.svg";
import TelegramIcon from "../../assets/telegram.svg";
import DiscordIcon from "../../assets/discord.svg";
import WhatsAppQRModal from "./WhatsAppQRModal";
import TelegramQRModal from "./TelegramQRModal";
import DiscordLinkModal from "./DiscordLinkModal";
import { fetchAllMCPs, connectMCP, disconnectMCP, getMCPStatus } from "../../api/coworkApi";
import hostedApi, { getHostedBaseUrl } from "../../api/hostedClient";
import { channelsApi } from '../../api/channelsClient';
import api from '../../api/axiosClient';
import { openExternalUrl } from "../../utils/openExternal";
import type { MCPFullInfo, MCPStatusItem } from "../../types/cowork";
import AddCustomMCPModal from "./AddCustomMCPModal";
import EditCustomMCPModal from "./EditCustomMCPModal";
import CustomMCPRow from "./CustomMCPRow";

/** Icon overrides for built-in MCPs — falls back to a generic web icon for unknown IDs. */
const MCP_ICONS: Record<string, { icon: string; iconDark?: string; bg?: string; innerBg?: string }> = {
  github: { icon: GithubIcon, iconDark: GithubDarkIcon },
  notion: { icon: NotionDarkIcon, iconDark: NotionIcon },
  context7: { icon: Context7 },
  canva: { icon: CanvaIcon },
  gmail: { icon: GoogleIcon },
  excalidraw: { icon: ExcalidrawIcon },
  stitch: { icon: StitchIcon, innerBg: '#FFABF2' },
  framer: { icon: FramerDarkIcon, iconDark: FramerIcon },
  remotion: { icon: RemotionIcon },
};

const ConnectorsSettings = () => {
  const { theme } = useTheme();
  const isDark = theme === "dark";

  const [mcps, setMcps] = useState<MCPFullInfo[]>([]);
  const [mcpStatus, setMcpStatus] = useState<Record<string, MCPStatusItem>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [connectingId, setConnectingId] = useState<string | null>(null);
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const [showAddModal, setShowAddModal] = useState(false);
  const [editingMcp, setEditingMcp] = useState<MCPFullInfo | null>(null);

  const [apiKeyMcp, setApiKeyMcp] = useState<MCPFullInfo | null>(null);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [apiKeyError, setApiKeyError] = useState<string | null>(null);

  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3000);
  };

  // Messaging channel states
  const [showWhatsAppQR, setShowWhatsAppQR] = useState(false);
  const [whatsappConnected, setWhatsappConnected] = useState(false);
  const [whatsappDisconnecting, setWhatsappDisconnecting] = useState(false);
  const [showTelegramQR, setShowTelegramQR] = useState(false);
  const [telegramLinked, setTelegramLinked] = useState(false);
  const [telegramUnlinking, setTelegramUnlinking] = useState(false);
  const [showDiscordLink, setShowDiscordLink] = useState(false);
  const [discordLinked, setDiscordLinked] = useState(false);
  const [discordUnlinking, setDiscordUnlinking] = useState(false);

  // ── Bridge diagnostics ──
  // Hits local /api/internal/bridge-debug → which proxies to hosted
  // /api/channels/bridge/_debug. Tells us whether THIS desktop's SSE listener
  // is currently registered on hosted under the user's cruxUserId. The single
  // load-bearing fact for "why does Telegram/Discord say my app is offline".
  type BridgeDebug = {
    userId: string;
    slug: string;
    selfSubscribed: boolean;
    selfListenerCount: number;
    totalSubscribers: number;
    subscribers: Array<{ cruxUserId: string; listenerCount: number }>;
    queues: Array<{ cruxUserId: string; pending: number }>;
  };
  const [bridgeDebug, setBridgeDebug] = useState<BridgeDebug | null>(null);
  const [bridgeError, setBridgeError] = useState<string | null>(null);
  const [bridgeLoading, setBridgeLoading] = useState(false);

  const loadMCPs = useCallback(async () => {
    try {
      setError(null);
      const [data, statusRes] = await Promise.all([fetchAllMCPs(), getMCPStatus()]);
      setMcps(data);
      setMcpStatus(statusRes.status ?? {});
    } catch (err) {
      setError("Failed to load connectors");
      console.error("[Connectors] Load error:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadChannelStatus = useCallback(async () => {
    try {
      const { data } = await channelsApi.get("/channels/status");
      setWhatsappConnected(data.whatsapp?.connected ?? false);

      try {
        const { data: tgData } = await channelsApi.get("/channels/telegram/link/me");
        setTelegramLinked(tgData.linked ?? false);
      } catch { /* non-critical */ }

      try {
        const { data: dcData } = await channelsApi.get("/channels/discord/link/me");
        setDiscordLinked(dcData.linked ?? false);
      } catch { /* non-critical */ }
    } catch {
      // non-critical
    }
  }, []);

  const loadBridgeDebug = useCallback(async () => {
    setBridgeLoading(true);
    setBridgeError(null);
    try {
      const { data } = await api.get<BridgeDebug>('/internal/bridge-debug');
      setBridgeDebug(data);
    } catch (err: any) {
      const detail = err?.response?.data?.error || err?.message || 'Unknown error';
      setBridgeError(detail);
      setBridgeDebug(null);
    } finally {
      setBridgeLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMCPs();
    loadChannelStatus();
    loadBridgeDebug();
    return () => {
      if (pollingRef.current) clearInterval(pollingRef.current);
    };
  }, [loadMCPs, loadChannelStatus, loadBridgeDebug]);

  const getIcon = (mcpId: string) => {
    const icons = MCP_ICONS[mcpId];
    if (!icons) return isDark ? WebWhite : WebBlack;
    return isDark && icons.iconDark ? icons.iconDark : icons.icon;
  };

  const handleToggleConnect = async (mcp: MCPFullInfo, apiKey?: string) => {
    try {
      setConnectingId(mcp.id);
      setError(null);
      if (mcp.connected) {
        await disconnectMCP(mcp.id);
        showToast(`${mcp.name} disconnected`, 'success');
      } else {
        // api_key / mcp_url MCPs need credentials before connecting
        if ((mcp.authType === 'api_key' || mcp.authType === 'mcp_url') && !apiKey) {
          setApiKeyMcp(mcp);
          setConnectingId(null);
          return;
        }

        // Both OAuth flavors must go through hosted:
        //   • 'oauth' (opencode_oauth — Notion, Canva): DCR + PKCE state needs
        //     the same process for start and callback.
        //   • 'custom_oauth' (GitHub, Google Workspace): clientId/clientSecret
        //     env vars (e.g. GITHUB_CLIENT_ID) only exist on the hosted Render
        //     backend, never on the local Electron-bundled one — local would
        //     return "Failed to generate OAuth URL".
        // AJAX /api/mcp/:id/oauth/start via hostedApi (cookies attach), get the
        // OAuth provider URL, open externally. Hosted callback completes the
        // exchange and forwards tokens to local via the OAuth drain.
        if (mcp.authType === 'oauth' || mcp.authType === 'custom_oauth') {
          const { data } = await hostedApi.get(`/api/mcp/${mcp.id}/oauth/start`);
          if (!data?.authUrl) {
            throw new Error('Hosted backend did not return an OAuth URL');
          }
          openExternalUrl(data.authUrl);
          let attempts = 0;
          let inFlight = false;
          if (pollingRef.current) clearInterval(pollingRef.current);
          pollingRef.current = setInterval(async () => {
            if (inFlight) return;
            attempts++;
            if (attempts > 40) {
              if (pollingRef.current) clearInterval(pollingRef.current);
              pollingRef.current = null;
              setConnectingId(null);
              return;
            }
            inFlight = true;
            try {
              // Hosted writes tokens, OAuth drain forwards to local — once local
              // has them, connectMCP no longer returns auth_required.
              const retry = await connectMCP(mcp.id);
              if (!retry.authUrl) {
                if (pollingRef.current) clearInterval(pollingRef.current);
                pollingRef.current = null;
                showToast(`${mcp.name} connected`, 'success');
                await loadMCPs();
                setConnectingId(null);
              }
            } catch {
              // 429 or transient — keep polling
            } finally {
              inFlight = false;
            }
          }, 3000);
          return;
        }

        const result = await connectMCP(
          mcp.id,
          mcp.authType === 'api_key' ? apiKey : undefined,
          mcp.authType === 'mcp_url' ? apiKey : undefined
        );
        if (result.authUrl) {
          const authTarget = result.authUrl.startsWith('http') ? result.authUrl : `${getHostedBaseUrl()}${result.authUrl}`;
          openExternalUrl(authTarget);
          // Poll connectMCP until the auth flow completes (browser redirect)
          let attempts = 0;
          let inFlight = false;
          if (pollingRef.current) clearInterval(pollingRef.current);
          pollingRef.current = setInterval(async () => {
            if (inFlight) return; // skip if previous request is still pending
            attempts++;
            if (attempts > 40) { // ~2min timeout at 3s intervals
              if (pollingRef.current) clearInterval(pollingRef.current);
              pollingRef.current = null;
              setConnectingId(null);
              return;
            }
            inFlight = true;
            try {
              const retryResult = await connectMCP(mcp.id);
              if (!retryResult.authUrl) {
                if (pollingRef.current) clearInterval(pollingRef.current);
                pollingRef.current = null;
                showToast(`${mcp.name} connected`, 'success');
                await loadMCPs();
                setConnectingId(null);
              }
            } catch {
              // 429 or network error — keep waiting, in-flight guard prevents pile-up
            } finally {
              inFlight = false;
            }
          }, 3000);
          return;
        }
        if (result.apiKeyRequired) {
          setApiKeyMcp(mcp);
          setConnectingId(null);
          return;
        }
        if (result.mcpUrlRequired) {
          setApiKeyMcp(mcp);
          if (result.errorMessage) setApiKeyError(result.errorMessage);
          setConnectingId(null);
          return;
        }
        showToast(`${mcp.name} connected`, 'success');
      }
      await loadMCPs();
    } catch (err: unknown) {
      const raw = extractErrorMessage(err, `Failed to ${mcp.connected ? "disconnect" : "connect"} ${mcp.name}`);
      const classified = classifyError(raw);
      setError(classified.message);
      showToast(classified.message, 'error');
    } finally {
      if (!pollingRef.current) setConnectingId(null);
    }
  };

  const [apiKeySubmitting, setApiKeySubmitting] = useState(false);
  const handleApiKeySubmit = async () => {
    if (!apiKeyMcp || !apiKeyInput.trim() || apiKeySubmitting) return;
    setApiKeyError(null);
    const mcp = apiKeyMcp;
    const key = apiKeyInput.trim();

    // Client-side URL validation for mcp_url connectors
    if (mcp.authType === 'mcp_url') {
      try {
        const parsed = new URL(key);
        if (!['http:', 'https:'].includes(parsed.protocol)) {
          setApiKeyError('URL must start with http:// or https://');
          return;
        }
      } catch {
        setApiKeyError('Invalid URL format. Paste the full MCP URL.');
        return;
      }
    }

    // Attempt connection while keeping the modal visible for error feedback
    setApiKeySubmitting(true);
    try {
      const result = await connectMCP(
        mcp.id,
        mcp.authType === 'api_key' ? key : undefined,
        mcp.authType === 'mcp_url' ? key : undefined
      );

      // Connection returned an error — keep modal open with inline feedback
      if (result.mcpUrlRequired || result.apiKeyRequired) {
        setApiKeyError(result.errorMessage || 'Connection failed. Check the URL and try again.');
        return;
      }
      if (result.authUrl) {
        const authTarget = result.authUrl.startsWith('http') ? result.authUrl : `${getHostedBaseUrl()}${result.authUrl}`;
        openExternalUrl(authTarget);
        setApiKeyMcp(null);
        setApiKeyInput("");
        return;
      }

      // Success — close and refresh the connectors list
      setApiKeyMcp(null);
      setApiKeyInput("");
      await loadMCPs();
    } catch (err: unknown) {
      setApiKeyError(classifyError(extractErrorMessage(err, 'Connection failed. The URL may be invalid or expired.')).message);
    } finally {
      setApiKeySubmitting(false);
    }
  };

  // Separate built-in connectors from user-added custom ones
  const builtInMcps = mcps.filter((mcp) => !mcp.requiresExtension && !mcp.isCustom);
  const customMcps = mcps.filter((mcp) => mcp.isCustom);

  return (
    <div>
      {toast && (
        <div
          className="fixed top-0 left-0 right-0 z-50 pointer-events-none flex flex-col items-center pt-14 px-4 animate-fade-in"
        >
          <div
            className="pointer-events-auto flex items-center gap-2.5 py-3 px-5 font-family-satoshi text-sm font-medium max-w-2xl"
            style={toast.type === 'error' ? {
              backgroundColor: isDark ? 'rgba(127, 29, 29, 0.50)' : 'rgba(255, 200, 200, 0.35)',
              border: `1.5px solid ${isDark ? 'rgba(185, 28, 28, 0.60)' : 'rgba(248, 140, 140, 0.50)'}`,
              borderRadius: 10,
              color: isDark ? '#fca5a5' : '#e07070',
            } : {
              backgroundColor: isDark ? 'rgba(22, 101, 52, 0.50)' : 'rgba(187, 247, 208, 0.45)',
              border: `1.5px solid ${isDark ? 'rgba(34, 197, 94, 0.50)' : 'rgba(74, 222, 128, 0.60)'}`,
              borderRadius: 10,
              color: isDark ? '#86efac' : '#15803d',
            }}
          >
            <svg className="w-4.5 h-4.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              {toast.type === 'success'
                ? <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                : <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4.5c-.77-.833-2.694-.833-3.464 0L3.34 16.5c-.77.833.192 2.5 1.732 2.5z" />
              }
            </svg>
            {toast.message}
          </div>
        </div>
      )}

      <div className="mb-6">
        <h2 className="text-md font-semibold text-light-text-primary dark:text-white font-family-satoshi mb-2">
          Connectors
        </h2>
        <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
          Allow Crux to reference other apps and services for more context.
        </p>
      </div>

      {error && (
        <div className="mb-4 p-3 bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 rounded-lg text-sm font-family-satoshi">
          {classifyError(error).message}
        </div>
      )}

      {/* Messaging channels — WhatsApp, Telegram, Discord */}
      <div className="mb-6">
        <h3 className="text-sm font-semibold text-light-text-primary dark:text-white font-family-satoshi mb-3">
          Apps
        </h3>
        <div className="flex flex-col">
          <div className="flex items-center justify-between py-3">
            <div className="flex items-center gap-4">
              <div
                className="w-10 h-10 rounded-lg flex items-center justify-center"
                style={{
                  backgroundColor: isDark ? '#1e1e1e' : '#ffffff',
                  boxShadow: !isDark ? '0 1px 4px rgba(0,0,0,0.10)' : undefined,
                }}
              >
                <img src={WhatsAppIcon} alt="WhatsApp" className="w-6 h-6" />
              </div>
              <span className="text-sm font-family-satoshi font-medium text-light-text-primary dark:text-white">
                WhatsApp
              </span>
            </div>
            <button
              onClick={async () => {
                if (whatsappConnected) {
                  setWhatsappDisconnecting(true);
                  try {
                    await channelsApi.post("/channels/whatsapp/disconnect");
                    setWhatsappConnected(false);
                    showToast("Disconnected", "error");
                  } catch {}
                  setWhatsappDisconnecting(false);
                } else {
                  setShowWhatsAppQR(true);
                }
              }}
              disabled={whatsappDisconnecting}
              className={`w-24 py-1.5 rounded-lg text-xs font-medium font-family-satoshi cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed border ${
                whatsappConnected
                  ? "border-red-500 text-red-500 hover:bg-red-100 dark:hover:bg-red-500/10"
                  : "border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-[#e0e0e0] dark:hover:bg-[#2a2a2a]"
              }`}
            >
              {whatsappDisconnecting ? "..." : whatsappConnected ? "Disconnect" : "Connect"}
            </button>
          </div>

          <div className="flex items-center justify-between py-3">
            <div className="flex items-center gap-4">
              <div
                className="w-10 h-10 rounded-lg flex items-center justify-center"
                style={{
                  backgroundColor: isDark ? '#1e1e1e' : '#ffffff',
                  boxShadow: !isDark ? '0 1px 4px rgba(0,0,0,0.10)' : undefined,
                }}
              >
                <img src={TelegramIcon} alt="Telegram" className="w-6 h-6" />
              </div>
              <span className="text-sm font-family-satoshi font-medium text-light-text-primary dark:text-white">
                Telegram
              </span>
            </div>
            <button
              onClick={async () => {
                if (telegramLinked) {
                  setTelegramUnlinking(true);
                  try {
                    await channelsApi.delete("/channels/telegram/link/me");
                    setTelegramLinked(false);
                    showToast("Disconnected", "error");
                  } catch {}
                  setTelegramUnlinking(false);
                } else {
                  setShowTelegramQR(true);
                }
              }}
              disabled={telegramUnlinking}
              className={`w-24 py-1.5 rounded-lg text-xs font-medium font-family-satoshi cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed border ${
                telegramLinked
                  ? "border-red-500 text-red-500 hover:bg-red-100 dark:hover:bg-red-500/10"
                  : "border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-[#e0e0e0] dark:hover:bg-[#2a2a2a]"
              }`}
            >
              {telegramUnlinking ? "..." : telegramLinked ? "Disconnect" : "Connect"}
            </button>
          </div>

          <div className="flex items-center justify-between py-3">
            <div className="flex items-center gap-4">
              <div
                className="w-10 h-10 rounded-lg flex items-center justify-center"
                style={{
                  backgroundColor: isDark ? '#1e1e1e' : '#ffffff',
                  boxShadow: !isDark ? '0 1px 4px rgba(0,0,0,0.10)' : undefined,
                }}
              >
                <img src={DiscordIcon} alt="Discord" className="w-6 h-6" />
              </div>
              <span className="text-sm font-family-satoshi font-medium text-light-text-primary dark:text-white">
                Discord
              </span>
            </div>
            <button
              onClick={async () => {
                if (discordLinked) {
                  setDiscordUnlinking(true);
                  try {
                    await channelsApi.delete("/channels/discord/link/me");
                    setDiscordLinked(false);
                    showToast("Disconnected", "error");
                  } catch {}
                  setDiscordUnlinking(false);
                } else {
                  setShowDiscordLink(true);
                }
              }}
              disabled={discordUnlinking}
              className={`w-24 py-1.5 rounded-lg text-xs font-medium font-family-satoshi cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed border ${
                discordLinked
                  ? "border-red-500 text-red-500 hover:bg-red-100 dark:hover:bg-red-500/10"
                  : "border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-[#e0e0e0] dark:hover:bg-[#2a2a2a]"
              }`}
            >
              {discordUnlinking ? "..." : discordLinked ? "Disconnect" : "Connect"}
            </button>
          </div>
        </div>
      </div>

      {/* ── Bridge diagnostics ──
          Surfaces whether this desktop's SSE listener is registered on hosted.
          When the bot DMs report "Crux desktop app is offline" yet the app is
          running, this panel tells you which side broke: SSE never connected
          vs. cruxUserId mismatch (stale channelLink). */}
      <div className="mb-6">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold text-light-text-primary dark:text-white font-family-satoshi">
            Connection diagnostics
          </h3>
          <button
            onClick={loadBridgeDebug}
            disabled={bridgeLoading}
            className="px-3 py-1 rounded-lg text-xs font-medium font-family-satoshi cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-[#e0e0e0] dark:hover:bg-[#2a2a2a]"
          >
            {bridgeLoading ? "Checking..." : "Recheck"}
          </button>
        </div>
        <div className="rounded-lg border border-light-sidebar-stroke dark:border-dark-sidebar-stroke p-3 text-xs font-family-satoshi">
          {bridgeError && (
            <div className="text-red-500 dark:text-red-400">
              Error: {bridgeError}
            </div>
          )}
          {!bridgeError && !bridgeDebug && !bridgeLoading && (
            <div className="text-light-text-secondary dark:text-dark-text-secondary">
              Not checked yet.
            </div>
          )}
          {bridgeDebug && (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center gap-2">
                <span
                  className={`inline-block w-2 h-2 rounded-full ${
                    bridgeDebug.selfSubscribed ? "bg-green-500" : "bg-red-500"
                  }`}
                />
                <span className="text-light-text-primary dark:text-white font-medium">
                  {bridgeDebug.selfSubscribed
                    ? "Bridge connected — messages from Telegram/Discord will reach this app"
                    : "Bridge not connected — incoming DMs will be told the app is offline"}
                </span>
              </div>
              <div className="text-light-text-secondary dark:text-dark-text-secondary">
                user: {bridgeDebug.slug} ({bridgeDebug.userId.slice(0, 8)}…) · listeners: {bridgeDebug.selfListenerCount} · total subscribers on hosted: {bridgeDebug.totalSubscribers}
              </div>
              {!bridgeDebug.selfSubscribed && bridgeDebug.totalSubscribers > 0 && (
                <div className="text-amber-600 dark:text-amber-400">
                  Other users are subscribed but you aren't — likely a stale channel link. Try unlinking and re-linking the channel.
                </div>
              )}
              <details className="mt-1">
                <summary className="cursor-pointer text-light-text-secondary dark:text-dark-text-secondary">
                  Raw response
                </summary>
                <pre className="mt-1 p-2 rounded bg-black/5 dark:bg-white/5 overflow-auto max-h-40 text-[10px]">
                  {JSON.stringify(bridgeDebug, null, 2)}
                </pre>
              </details>
            </div>
          )}
        </div>
      </div>

      <hr className="border-light-sidebar-stroke dark:border-dark-sidebar-stroke mb-6" />

      {/* Built-in MCP connectors */}
      <div className="flex flex-col">
        {loading
          ? Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center justify-between py-3 animate-pulse">
                <div className="flex items-center gap-4">
                  <div className={`w-10 h-10 rounded-lg ${isDark ? 'bg-[#2a2a2a]' : 'bg-[#e8e8e8]'}`} />
                  <div className={`h-4 w-24 rounded ${isDark ? 'bg-[#2a2a2a]' : 'bg-[#e8e8e8]'}`} />
                </div>
                <div className={`w-24 h-8 rounded-lg ${isDark ? 'bg-[#2a2a2a]' : 'bg-[#e8e8e8]'}`} />
              </div>
            ))
          : builtInMcps.map((mcp) => {
              const icon = getIcon(mcp.id);
              const iconConfig = MCP_ICONS[mcp.id];
              const isBusy = connectingId === mcp.id;

              return (
                <div key={mcp.id} className="flex items-center justify-between py-3">
                  <div className="flex items-center gap-4">
                    <div
                      className="w-10 h-10 rounded-lg flex items-center justify-center"
                      style={{
                        backgroundColor: iconConfig?.bg || (isDark ? '#1e1e1e' : '#ffffff'),
                        boxShadow: !isDark ? '0 1px 4px rgba(0,0,0,0.10)' : undefined,
                      }}
                    >
                      {iconConfig?.innerBg ? (
                        <div
                          className="w-7 h-7 rounded-md flex items-center justify-center"
                          style={{ backgroundColor: iconConfig.innerBg }}
                        >
                          <img src={icon} alt={mcp.name} className="w-4 h-4" />
                        </div>
                      ) : (
                        <img src={icon} alt={mcp.name} className="w-6 h-6" />
                      )}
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
            })
        }
      </div>

      <div className="mt-6">
        <button
          onClick={() => setShowAddModal(true)}
          className="px-4 py-2 rounded-xl text-sm font-medium border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-gray-50 dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors font-family-satoshi"
        >
          Add custom connector
        </button>
      </div>

      {customMcps.length > 0 && (
        <div className="mt-4 flex flex-col">
          {customMcps.map((mcp) => (
            <CustomMCPRow
              key={mcp.id}
              mcp={mcp}
              status={mcpStatus[mcp.id]}
              onEdit={(m) => setEditingMcp(m)}
              onRefresh={loadMCPs}
              onError={(msg) => setError(msg)}
            />
          ))}
        </div>
      )}

      <WhatsAppQRModal
        isOpen={showWhatsAppQR}
        onClose={() => setShowWhatsAppQR(false)}
        onConnected={() => {
          setWhatsappConnected(true);
          setShowWhatsAppQR(false);
          showToast("Connected");
        }}
      />

      <TelegramQRModal
        isOpen={showTelegramQR}
        onClose={() => setShowTelegramQR(false)}
        onConnected={() => {
          setTelegramLinked(true);
          setShowTelegramQR(false);
          showToast("Connected");
        }}
      />

      <DiscordLinkModal
        isOpen={showDiscordLink}
        onClose={() => setShowDiscordLink(false)}
        onConnected={() => {
          setDiscordLinked(true);
          setShowDiscordLink(false);
          showToast("Connected");
        }}
      />

      <AddCustomMCPModal
        isOpen={showAddModal}
        onClose={() => setShowAddModal(false)}
        onAdded={loadMCPs}
      />

      <EditCustomMCPModal
        isOpen={!!editingMcp}
        mcp={editingMcp}
        onClose={() => setEditingMcp(null)}
        onUpdated={loadMCPs}
      />

      {apiKeyMcp && (
        <>
          <div className="fixed inset-0 bg-black/50 z-50" onClick={() => { if (!apiKeySubmitting) { setApiKeyMcp(null); setApiKeyInput(""); setApiKeyError(null); } }} />
          <div className={`fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[calc(100%-2rem)] max-w-96 rounded-xl p-6 shadow-xl border ${
            isDark ? 'bg-dark-bg border-[#333]' : 'bg-white border-[#e0e0e0]'
          }`}>
            <h3 className="text-sm font-semibold font-family-satoshi text-light-text-primary dark:text-white mb-1">
              Connect {apiKeyMcp.name}
            </h3>
            <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi mb-4">
              {apiKeyMcp.authType === 'mcp_url'
                ? 'Paste your Framer MCP URL. Install the Framer MCP plugin, then copy the URL it generates.'
                : 'Enter your API key to connect. You can get one from stitch.withgoogle.com'}
            </p>
            <input
              type={apiKeyMcp.authType === 'mcp_url' ? 'text' : 'password'}
              value={apiKeyInput}
              onChange={(e) => { setApiKeyInput(e.target.value); setApiKeyError(null); }}
              onKeyDown={(e) => { if (e.key === 'Enter') handleApiKeySubmit(); }}
              disabled={apiKeySubmitting}
              placeholder={apiKeyMcp.authType === 'mcp_url' ? 'https://mcp.unframer.co/sse?userId=...' : 'Paste your API key'}
              className={`w-full px-3 py-2 rounded-lg text-sm font-family-satoshi border outline-none disabled:opacity-50 ${
                isDark
                  ? 'bg-dark-input text-white placeholder:text-gray-500'
                  : 'bg-[#f5f5f5] text-light-text-primary placeholder:text-gray-400'
              } ${apiKeyError ? 'border-red-500 mb-1' : isDark ? 'border-[#333] mb-4' : 'border-[#e0e0e0] mb-4'}`}
              autoFocus
            />
            {apiKeyError && (
              <p className="text-xs text-red-500 font-family-satoshi mb-3">{apiKeyError}</p>
            )}
            <div className="flex gap-2 justify-end">
              <button
                onClick={() => { setApiKeyMcp(null); setApiKeyInput(""); setApiKeyError(null); }}
                disabled={apiKeySubmitting}
                className="px-3 py-1.5 rounded-lg text-xs font-medium font-family-satoshi border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white cursor-pointer hover:bg-gray-50 dark:hover:bg-[#2a2a2a] disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Cancel
              </button>
              <button
                onClick={handleApiKeySubmit}
                disabled={!apiKeyInput.trim() || apiKeySubmitting}
                className="px-3 py-1.5 rounded-lg text-xs font-medium font-family-satoshi bg-white dark:bg-dark-input text-light-text-primary dark:text-white border border-light-sidebar-stroke dark:border-dark-sidebar-stroke cursor-pointer hover:bg-gray-50 dark:hover:bg-[#2a2a2a] disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {apiKeySubmitting ? 'Connecting...' : 'Connect'}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default memo(ConnectorsSettings);
