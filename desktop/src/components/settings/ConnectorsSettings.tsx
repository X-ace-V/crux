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
import ChromeIcon from "../../assets/chrome.svg";
import ComputerUseIcon from "../../assets/computer-use.svg";
import WhatsAppIcon from "../../assets/whatsapp.svg";
import TelegramIcon from "../../assets/telegram.svg";
import DiscordIcon from "../../assets/discord.svg";
import WhatsAppQRModal from "./WhatsAppQRModal";
import TelegramQRModal from "./TelegramQRModal";
import DiscordLinkModal from "./DiscordLinkModal";
import {
  fetchAllMCPs,
  connectMCP,
  disconnectMCP,
  getMCPStatus,
  startGoogleOAuth,
  recheckGoogleCapabilities,
  getGoogleByokStatus,
  clearGoogleByokCredentials,
} from "../../api/coworkApi";
import hostedApi, { getHostedBaseUrl } from "../../api/hostedClient";
import { channelsApi, broadcastChannelsChanged, onChannelsChanged } from '../../api/channelsClient';
import { openExternalUrl } from "../../utils/openExternal";
import type { MCPFullInfo, MCPStatusItem, GoogleServiceCapability } from "../../types/cowork";
import AddCustomMCPModal from "./AddCustomMCPModal";
import EditCustomMCPModal from "./EditCustomMCPModal";
import CustomMCPRow from "./CustomMCPRow";
import GoogleConnectModal from "./GoogleConnectModal";
import ConnectorSetupGuideSheet from "./ConnectorSetupGuideSheet";
import googleGuideUrl from "../../content/google-setup-guide.md?url";
import whatsappGuideUrl from "../../content/whatsapp-setup-guide.md?url";
import telegramGuideUrl from "../../content/telegram-setup-guide.md?url";
import discordGuideUrl from "../../content/discord-setup-guide.md?url";

// Labels for the per-service rows under the Google card. Order matters: this
// is the order users see in the UI.
const GOOGLE_SERVICE_LABELS: Array<{ id: string; label: string }> = [
  { id: 'gmail', label: 'Gmail' },
  { id: 'drive', label: 'Google Drive' },
  { id: 'calendar', label: 'Google Calendar' },
  { id: 'docs', label: 'Google Docs' },
  { id: 'sheets', label: 'Google Sheets' },
  { id: 'slides', label: 'Google Slides' },
];

interface GoogleCapabilityListProps {
  capabilities?: Record<string, GoogleServiceCapability>;
  isDark: boolean;
  onRecheck: () => void;
  isRechecking: boolean;
}

const GoogleCapabilityList = ({
  capabilities,
  isDark,
  onRecheck,
  isRechecking,
}: GoogleCapabilityListProps) => (
  // bg-light-input / dark:bg-dark-input pick up the auto-frost rule under
  // html.glass (see index.css ~line 823), so this card reads as glass in
  // glass mode and stays solid (elevated input surface) in normal mode.
  <div
    className={`ml-14 mb-3 rounded-lg border p-3 bg-light-input dark:bg-dark-input ${
      isDark ? 'border-[#2a2a2a]' : 'border-gray-200'
    }`}
  >
    <div className="flex items-center justify-between mb-2">
      <span className="text-xs font-semibold font-family-satoshi text-light-text-primary dark:text-white">
        Services status
      </span>
      <button
        onClick={onRecheck}
        disabled={isRechecking}
        className={`text-[11px] px-2 py-1 rounded-md font-family-satoshi cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
          isDark ? 'bg-[#2a2a2a] text-white hover:bg-[#333]' : 'bg-white text-gray-900 hover:bg-gray-100 border border-gray-200'
        }`}
      >
        {isRechecking ? 'Re-checking…' : 'Re-check'}
      </button>
    </div>
    {!capabilities ? (
      <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
        Connect Google to see which services are working.
      </p>
    ) : (
      <div className="flex flex-col gap-1.5">
        {GOOGLE_SERVICE_LABELS.map(({ id, label }) => {
          const cap = capabilities[id];
          const status = cap?.status ?? 'unknown';
          const ok = status === 'ok';
          const dotColor = ok
            ? 'bg-green-500'
            : status === 'invalid_credentials'
              ? 'bg-red-500'
              : 'bg-yellow-500';
          return (
            <div key={id} className="flex items-start gap-2 text-xs font-family-satoshi">
              <span className={`mt-1.5 w-1.5 h-1.5 rounded-full shrink-0 ${dotColor}`} />
              <div className="flex-1">
                <div className="text-light-text-primary dark:text-white">{label}</div>
                {!ok && cap?.message && (
                  <div className="text-light-text-secondary dark:text-dark-text-secondary mt-0.5">
                    {cap.message}
                  </div>
                )}
                {!ok && cap?.fixUrl && (
                  <button
                    onClick={() => openExternalUrl(cap.fixUrl!)}
                    className="text-blue-600 dark:text-blue-400 hover:underline cursor-pointer mt-0.5"
                  >
                    Fix in Google Cloud →
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    )}
  </div>
);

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
  'chrome-browser': { icon: ChromeIcon },
  'computer-use': { icon: ComputerUseIcon },
};

type ConnectorGuideId = 'google' | 'whatsapp' | 'telegram' | 'discord';

const CONNECTOR_GUIDES: Record<
  ConnectorGuideId,
  {
    title: string;
    markdownUrl: string;
    subtitle: string;
    ariaLabel: string;
  }
> = {
  google: {
    title: 'Setup Guide',
    markdownUrl: googleGuideUrl,
    subtitle: 'Set up your Google OAuth client.',
    ariaLabel: 'Google Workspace Setup Guide',
  },
  whatsapp: {
    title: 'Setup Guide',
    markdownUrl: whatsappGuideUrl,
    subtitle: 'Pair WhatsApp as a linked device.',
    ariaLabel: 'WhatsApp Setup Guide',
  },
  telegram: {
    title: 'Connect Guide',
    markdownUrl: telegramGuideUrl,
    subtitle: 'Link Telegram to the Crux bot.',
    ariaLabel: 'Telegram Setup Guide',
  },
  discord: {
    title: 'Connect Guide',
    markdownUrl: discordGuideUrl,
    subtitle: 'Authorize Discord for the Crux bot.',
    ariaLabel: 'Discord Setup Guide',
  },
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
    if (type === 'success') {
      toastTimer.current = setTimeout(() => setToast(null), 3000);
    }
  };
  const dismissToast = () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(null);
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

  // Google Workspace BYOK
  const [showGoogleConnect, setShowGoogleConnect] = useState(false);
  const [activeGuide, setActiveGuide] = useState<ConnectorGuideId | null>(null);
  const [googleRedirectUri, setGoogleRedirectUri] = useState<string>('');
  const [googleExpanded, setGoogleExpanded] = useState(false);
  const [googleRechecking, setGoogleRechecking] = useState(false);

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
    // All three channels report PER-USER linked state. /channels/status returns
    // the shared adapter's lifecycle (one paired device for WhatsApp, one bot
    // process for Telegram/Discord) which is global — using it as the user's
    // connection state made disconnect look like a no-op for the user.
    try {
      const { data: waData } = await channelsApi.get("/channels/whatsapp/link/me");
      setWhatsappConnected(waData.linked ?? false);
    } catch { /* non-critical */ }

    try {
      const { data: tgData } = await channelsApi.get("/channels/telegram/link/me");
      setTelegramLinked(tgData.linked ?? false);
    } catch { /* non-critical */ }

    try {
      const { data: dcData } = await channelsApi.get("/channels/discord/link/me");
      setDiscordLinked(dcData.linked ?? false);
    } catch { /* non-critical */ }
  }, []);

  // Lazy-loaded once on mount so the Setup Guide can show the exact redirect
  // URI without a round-trip every time the sheet opens.
  useEffect(() => {
    getGoogleByokStatus()
      .then((s) => setGoogleRedirectUri(s.redirectUri))
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadMCPs();
    loadChannelStatus();
    // Re-fetch when any other tab/page reports a channel link change so this
    // panel doesn't show stale state after a Connect/Disconnect on the chat
    // welcome screen.
    const off = onChannelsChanged(() => { loadChannelStatus(); });
    return () => {
      if (pollingRef.current) clearInterval(pollingRef.current);
      off();
    };
  }, [loadMCPs, loadChannelStatus]);

  const getIcon = (mcpId: string) => {
    const icons = MCP_ICONS[mcpId];
    if (!icons) return isDark ? WebWhite : WebBlack;
    return isDark && icons.iconDark ? icons.iconDark : icons.icon;
  };

  // Poll local connectMCP every 3s until OAuth flow completes (browser redirect
  // finishes, tokens land, the next /connect succeeds without auth_required).
  // Shared between the BYOK Google flow and the api_key fallback.
  const pollLocalConnectUntilDone = (mcp: MCPFullInfo) => {
    let attempts = 0;
    let inFlight = false;
    if (pollingRef.current) clearInterval(pollingRef.current);
    pollingRef.current = setInterval(async () => {
      if (inFlight) return;
      attempts++;
      if (attempts > 20) { // ~1 min — reset silently to "Connect" if not signed in by now
        if (pollingRef.current) clearInterval(pollingRef.current);
        pollingRef.current = null;
        setConnectingId(null);
        return;
      }
      inFlight = true;
      try {
        const retry = await connectMCP(mcp.id);
        if (!retry.authUrl) {
          if (pollingRef.current) clearInterval(pollingRef.current);
          pollingRef.current = null;
          showToast(`${mcp.name} connected`, 'success');
          await loadMCPs();
          setConnectingId(null);
        }
      } catch {
        // 429 / transient — keep polling
      } finally {
        inFlight = false;
      }
    }, 3000);
  };

  // User can click the busy button to abort an in-flight OAuth attempt
  // (most useful when Google has already shown them an error in the browser
  // and they want to retry without waiting for the 1-minute timeout).
  const cancelConnect = (mcp: MCPFullInfo) => {
    if (pollingRef.current) clearInterval(pollingRef.current);
    pollingRef.current = null;
    setConnectingId(null);
    showToast(`${mcp.name} connection cancelled`, 'error');
  };

  // Google Workspace specifically: BYOK + local OAuth (custom flow, not the
  // hosted-mediated one used by GitHub).
  const handleGoogleConnect = async () => {
    try {
      // Always open the key modal on (re)connect so the user can paste fresh
      // Client ID / Secret. Disconnect already wipes saved keys, so the only
      // time keys linger while disconnected is after a failed/cancelled
      // attempt — exactly when the user needs to re-enter (previously they were
      // stuck reusing the old, possibly-wrong keys with no way to refill).
      const status = await getGoogleByokStatus();
      setGoogleRedirectUri(status.redirectUri);
      setShowGoogleConnect(true);
      setConnectingId(null);
      return;
    } catch (err: unknown) {
      const raw = extractErrorMessage(err, 'Could not start Google sign-in.');
      const classified = classifyError(raw);
      setError(classified.message);
      showToast(classified.message, 'error');
      setConnectingId(null);
    }
  };

  const handleRecheckGoogle = async () => {
    try {
      setGoogleRechecking(true);
      await recheckGoogleCapabilities();
      await loadMCPs();
      showToast('Google services re-checked', 'success');
    } catch (err) {
      const msg = extractErrorMessage(err, 'Re-check failed.');
      showToast(classifyError(msg).message, 'error');
    } finally {
      setGoogleRechecking(false);
    }
  };

  const handleToggleConnect = async (mcp: MCPFullInfo, apiKey?: string) => {
    try {
      setConnectingId(mcp.id);
      setError(null);
      if (mcp.connected) {
        await disconnectMCP(mcp.id);
        if (mcp.id === 'gmail') {
          // BYOK-aware disconnect: also clear the saved Client ID / Secret so
          // the next Connect starts from a clean state.
          try { await clearGoogleByokCredentials(); } catch { /* best-effort */ }
        }
        showToast(`${mcp.name} disconnected`, 'success');
      } else {
        // Google Workspace gets its own flow — BYOK + local OAuth.
        if (mcp.id === 'gmail') {
          await handleGoogleConnect();
          return;
        }

        // api_key / mcp_url MCPs need credentials before connecting
        if ((mcp.authType === 'api_key' || mcp.authType === 'mcp_url') && !apiKey) {
          setApiKeyMcp(mcp);
          setConnectingId(null);
          return;
        }

        // Hosted-mediated OAuth flavors:
        //   • 'oauth' (opencode_oauth — Notion, Canva): DCR + PKCE state needs
        //     the same process for start and callback.
        //   • 'custom_oauth' for GitHub: clientId/clientSecret env vars only
        //     exist on the hosted Render backend.
        // Google Workspace ('gmail', also custom_oauth) is handled above by
        // handleGoogleConnect — BYOK keys live locally so the whole flow
        // runs against the local backend.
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
            if (attempts > 20) { // ~1 min — reset silently to "Connect"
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
            if (attempts > 20) { // ~1 min — reset silently to "Connect"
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
  const builtInMcps = mcps.filter((mcp) => !mcp.isCustom);
  const customMcps = mcps.filter((mcp) => mcp.isCustom);

  return (
    <div>
      {toast && (
        <div
          className="fixed top-0 left-0 right-0 z-50 pointer-events-none flex flex-col items-center pt-14 px-4 animate-fade-in"
        >
          <div
            className="pointer-events-auto flex items-center gap-2.5 py-2 px-5 font-family-satoshi text-sm font-medium max-w-2xl"
            style={toast.type === 'error' ? {
              backgroundColor: isDark ? 'rgba(127, 29, 29, 0.50)' : 'rgba(255, 200, 200, 0.35)',
              border: `1px solid ${isDark ? 'rgba(185, 28, 28, 0.60)' : 'rgba(248, 140, 140, 0.50)'}`,
              borderRadius: 10,
              color: isDark ? '#fca5a5' : '#e07070',
            } : {
              backgroundColor: isDark ? 'rgba(22, 101, 52, 0.50)' : 'rgba(187, 247, 208, 0.45)',
              border: `1px solid ${isDark ? 'rgba(34, 197, 94, 0.50)' : 'rgba(74, 222, 128, 0.60)'}`,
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
            <span>{toast.message}</span>
            <button
              onClick={dismissToast}
              className="ml-auto opacity-70 hover:opacity-100 cursor-pointer transition-opacity"
              aria-label="Dismiss"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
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
            <div className="flex items-center gap-2">
              <button
                onClick={() => setActiveGuide('whatsapp')}
                className="px-3 py-1.5 rounded-lg text-xs font-medium font-family-satoshi border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-secondary dark:text-dark-text-secondary hover:bg-gray-50 dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors"
                title="Open Setup Guide"
              >
                Setup Guide
              </button>
              <button
                onClick={async () => {
                  if (whatsappConnected) {
                    setWhatsappDisconnecting(true);
                    try {
                      await channelsApi.post("/channels/whatsapp/disconnect");
                      setWhatsappConnected(false);
                      broadcastChannelsChanged();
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
            <div className="flex items-center gap-2">
              <button
                onClick={() => setActiveGuide('telegram')}
                className="px-3 py-1.5 rounded-lg text-xs font-medium font-family-satoshi border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-secondary dark:text-dark-text-secondary hover:bg-gray-50 dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors"
                title="Open Setup Guide"
              >
                Setup Guide
              </button>
              <button
                onClick={async () => {
                  if (telegramLinked) {
                    setTelegramUnlinking(true);
                    try {
                      await channelsApi.delete("/channels/telegram/link/me");
                      setTelegramLinked(false);
                      broadcastChannelsChanged();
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
            <div className="flex items-center gap-2">
              <button
                onClick={() => setActiveGuide('discord')}
                className="px-3 py-1.5 rounded-lg text-xs font-medium font-family-satoshi border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-secondary dark:text-dark-text-secondary hover:bg-gray-50 dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors"
                title="Open Setup Guide"
              >
                Setup Guide
              </button>
              <button
                onClick={async () => {
                  if (discordLinked) {
                    setDiscordUnlinking(true);
                    try {
                      await channelsApi.delete("/channels/discord/link/me");
                      setDiscordLinked(false);
                      broadcastChannelsChanged();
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
              const isGoogle = mcp.id === 'gmail';
              const isExpanded = isGoogle && googleExpanded;

              return (
                <div key={mcp.id} className="py-1">
                  <div className="flex items-center justify-between py-3">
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

                    <div className="flex items-center gap-2">
                      {isGoogle && (
                        <button
                          onClick={() => setActiveGuide('google')}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium font-family-satoshi border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-secondary dark:text-dark-text-secondary hover:bg-gray-50 dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors"
                          title="Open Setup Guide"
                        >
                          Setup Guide
                        </button>
                      )}
                      {isGoogle && mcp.connected && (
                        <button
                          onClick={() => setGoogleExpanded((v) => !v)}
                          className="p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors"
                          title={isExpanded ? 'Hide details' : 'Show service status'}
                          aria-label={isExpanded ? 'Collapse' : 'Expand'}
                        >
                          <svg
                            className={`w-4 h-4 text-light-text-secondary dark:text-dark-text-secondary transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                            fill="none"
                            viewBox="0 0 24 24"
                            stroke="currentColor"
                            strokeWidth={2}
                          >
                            <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                          </svg>
                        </button>
                      )}
                      <button
                        onClick={() => isBusy ? cancelConnect(mcp) : handleToggleConnect(mcp)}
                        title={isBusy ? 'Click to cancel' : undefined}
                        className={`w-24 py-1.5 rounded-lg text-xs font-medium font-family-satoshi cursor-pointer transition-colors border ${
                          mcp.connected
                            ? "border-red-500 text-red-500 hover:bg-red-100 dark:hover:bg-red-500/10"
                            : "border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-[#e0e0e0] dark:hover:bg-[#2a2a2a]"
                        }`}
                      >
                        {isBusy ? "Cancel" : mcp.connected ? "Disconnect" : "Connect"}
                      </button>
                    </div>
                  </div>

                  {isGoogle && isExpanded && (
                    <GoogleCapabilityList
                      capabilities={mcp.capabilities}
                      isDark={isDark}
                      onRecheck={handleRecheckGoogle}
                      isRechecking={googleRechecking}
                    />
                  )}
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
          broadcastChannelsChanged();
          showToast("Connected");
        }}
      />

      <TelegramQRModal
        isOpen={showTelegramQR}
        onClose={() => setShowTelegramQR(false)}
        onConnected={() => {
          setTelegramLinked(true);
          setShowTelegramQR(false);
          broadcastChannelsChanged();
          showToast("Connected");
        }}
      />

      <DiscordLinkModal
        isOpen={showDiscordLink}
        onClose={() => setShowDiscordLink(false)}
        onConnected={() => {
          setDiscordLinked(true);
          setShowDiscordLink(false);
          broadcastChannelsChanged();
          showToast("Connected");
        }}
      />

      <AddCustomMCPModal
        isOpen={showAddModal}
        onClose={() => setShowAddModal(false)}
        onAdded={loadMCPs}
      />

      <GoogleConnectModal
        isOpen={showGoogleConnect}
        onClose={() => { setShowGoogleConnect(false); setConnectingId(null); }}
        onOpenGuide={() => setActiveGuide('google')}
        onSaved={async () => {
          setShowGoogleConnect(false);
          // Keys saved — kick off OAuth immediately so the user sees the
          // Google sign-in screen as the natural next step.
          const gmail = mcps.find((m) => m.id === 'gmail');
          if (!gmail) { setConnectingId(null); return; }
          try {
            setConnectingId('gmail');
            const { authUrl } = await startGoogleOAuth();
            openExternalUrl(authUrl);
            pollLocalConnectUntilDone(gmail);
          } catch (err) {
            const msg = extractErrorMessage(err, 'Could not start Google sign-in.');
            showToast(classifyError(msg).message, 'error');
            setConnectingId(null);
          }
        }}
      />

      {activeGuide && (
        <ConnectorSetupGuideSheet
          isOpen={!!activeGuide}
          onClose={() => setActiveGuide(null)}
          title={CONNECTOR_GUIDES[activeGuide].title}
          markdownUrl={CONNECTOR_GUIDES[activeGuide].markdownUrl}
          subtitle={CONNECTOR_GUIDES[activeGuide].subtitle}
          ariaLabel={CONNECTOR_GUIDES[activeGuide].ariaLabel}
          replacements={{ REDIRECT_URI: googleRedirectUri }}
        />
      )}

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
