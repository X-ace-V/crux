/**
 * Remote — messaging channel integrations (WhatsApp, Telegram, Discord).
 * Split out of ConnectorsSettings into its own settings tab.
 */

import { useState, useEffect, useCallback, useRef, memo } from "react";
import { useTheme } from "../../context/ThemeContext";
import WhatsAppIcon from "../../assets/whatsapp.svg";
import TelegramIcon from "../../assets/telegram.svg";
import DiscordIcon from "../../assets/discord.svg";
import EmailIcon from "../../assets/email-channel.svg";
import InfoIcon from "../../assets/i.svg";
import CloudAgentIcon from "../../assets/cloud-agent.svg";
import WhatsAppQRModal from "./WhatsAppQRModal";
import TelegramQRModal from "./TelegramQRModal";
import DiscordLinkModal from "./DiscordLinkModal";
import EmailConnectModal from "./EmailConnectModal";
import CloudAgentPairingModal, { CLOUD_AGENT_DOCKER_IMAGE } from "./CloudAgentPairingModal";
import ConnectorSetupGuideSheet from "./ConnectorSetupGuideSheet";
import { channelsApi, broadcastChannelsChanged, onChannelsChanged } from "../../api/channelsClient";
import api from "../../api/axiosClient";
import whatsappGuideUrl from "../../content/whatsapp-setup-guide.md?url";
import telegramGuideUrl from "../../content/telegram-setup-guide.md?url";
import discordGuideUrl from "../../content/discord-setup-guide.md?url";
import emailGuideUrl from "../../content/email-setup-guide.md?url";
import cloudAgentGuideUrl from "../../content/cloud-agent-setup-guide.md?url";

type RemoteGuideId = 'whatsapp' | 'telegram' | 'discord' | 'email' | 'cloud';

// Cloud-agent status can flip without any user action in this window (the
// container on the VPS starts/stops) — refresh it on a slow cadence while
// the tab is open. Channel link states only change via user flows, so they
// keep their event-driven refresh.
const CLOUD_STATUS_POLL_MS = 20_000;

const REMOTE_GUIDES: Record<
  RemoteGuideId,
  { title: string; markdownUrl: string; subtitle: string; ariaLabel: string; replacements?: Record<string, string> }
> = {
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
  email: {
    title: 'Connect Guide',
    markdownUrl: emailGuideUrl,
    subtitle: 'Give your agent its own mailbox.',
    ariaLabel: 'Email Setup Guide',
  },
  cloud: {
    title: 'Setup Guide',
    markdownUrl: cloudAgentGuideUrl,
    subtitle: 'Run Crux 24/7 on your own server.',
    ariaLabel: 'Cloud Agent Setup Guide',
    replacements: { dockerImage: CLOUD_AGENT_DOCKER_IMAGE },
  },
};

const RemoteSettings = () => {
  const { theme } = useTheme();
  const isDark = theme === "dark";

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

  const [showWhatsAppQR, setShowWhatsAppQR] = useState(false);
  const [whatsappConnected, setWhatsappConnected] = useState(false);
  const [whatsappDisconnecting, setWhatsappDisconnecting] = useState(false);
  const [showTelegramQR, setShowTelegramQR] = useState(false);
  const [telegramLinked, setTelegramLinked] = useState(false);
  const [telegramUnlinking, setTelegramUnlinking] = useState(false);
  // Deploy-wide Telegram kill switch (TELEGRAM_ENABLED on the server). Defaults
  // to true so the card stays interactive until the server says otherwise.
  const [telegramAvailable, setTelegramAvailable] = useState(true);
  const [showTelegramNotice, setShowTelegramNotice] = useState(false);
  const [showDiscordLink, setShowDiscordLink] = useState(false);
  const [discordLinked, setDiscordLinked] = useState(false);
  const [discordUnlinking, setDiscordUnlinking] = useState(false);
  const [showEmailConnect, setShowEmailConnect] = useState(false);
  const [emailLinked, setEmailLinked] = useState(false);
  const [emailDisconnecting, setEmailDisconnecting] = useState(false);

  const [activeGuide, setActiveGuide] = useState<RemoteGuideId | null>(null);
  const [showWhatsappNotice, setShowWhatsappNotice] = useState(false);

  // null = still checking (renders a neutral pulse instead of a wrong state)
  const [cloudOnline, setCloudOnline] = useState<boolean | null>(null);
  // 'mismatch' = container holds an old sync secret (desktop re-paired
  // without it) — key sync is broken until the user re-pairs.
  const [cloudSecretMismatch, setCloudSecretMismatch] = useState(false);
  const [showCloudPair, setShowCloudPair] = useState(false);

  const loadCloudStatus = useCallback(async () => {
    try {
      const { data } = await api.get("/cloud/status");
      setCloudOnline(data.cloudOnline ?? false);
      setCloudSecretMismatch(data.secretStatus === "mismatch");
    } catch {
      setCloudOnline(false);
    }
  }, []);

  useEffect(() => {
    loadCloudStatus();
    const timer = setInterval(loadCloudStatus, CLOUD_STATUS_POLL_MS);
    return () => clearInterval(timer);
  }, [loadCloudStatus]);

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
      setTelegramAvailable(tgData.available ?? true);
    } catch { /* non-critical */ }

    try {
      const { data: dcData } = await channelsApi.get("/channels/discord/link/me");
      setDiscordLinked(dcData.linked ?? false);
    } catch { /* non-critical */ }

    try {
      const { data: emData } = await channelsApi.get("/channels/email/link/me");
      setEmailLinked(emData.linked ?? false);
    } catch { /* non-critical */ }
  }, []);

  useEffect(() => {
    loadChannelStatus();
    // Re-fetch when any other tab/page reports a channel link change so this
    // panel doesn't show stale state after a Connect/Disconnect elsewhere.
    const off = onChannelsChanged(() => { loadChannelStatus(); });
    return () => { off(); };
  }, [loadChannelStatus]);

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
          Remote
        </h2>
        <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
          Connect Crux to messaging channels so you can chat with it from WhatsApp, Telegram, Discord, or Email.
        </p>
      </div>

      {/* ── Crux Cloud ── the user's self-hosted second device. Distinct card
          (not a plain channel row): it's what keeps every row below working
          when this computer is off. Tinted with the user's chosen accent
          (same opacities regardless of palette; glass mode's locked accent
          flows through the same vars). */}
      <div
        className="rounded-xl p-4 mb-5 font-family-satoshi"
        style={{
          backgroundColor: `color-mix(in srgb, ${isDark ? 'var(--color-accent-dark)' : 'var(--color-accent)'} ${isDark ? '7%' : '5%'}, transparent)`,
          border: `1px solid color-mix(in srgb, ${isDark ? 'var(--color-accent-dark)' : 'var(--color-accent)'} ${isDark ? '35%' : '30%'}, transparent)`,
        }}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4">
            <div
              className="w-10 h-10 rounded-lg flex items-center justify-center"
              style={{
                backgroundColor: isDark ? '#1e1e1e' : '#ffffff',
                boxShadow: !isDark ? '0 1px 4px rgba(0,0,0,0.10)' : undefined,
              }}
            >
              <img src={CloudAgentIcon} alt="Cloud Agent" className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium text-light-text-primary dark:text-white">
                  Crux Cloud
                </span>
                <span className="flex items-center gap-1.5 text-xs">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      cloudOnline === null
                        ? "bg-gray-400 animate-pulse"
                        : cloudOnline && cloudSecretMismatch
                          ? "bg-amber-500"
                          : cloudOnline
                            ? "bg-green-500"
                            : "bg-gray-400"
                    }`}
                  />
                  <span
                    className={
                      cloudOnline && cloudSecretMismatch
                        ? "text-amber-600 dark:text-amber-400"
                        : cloudOnline
                          ? "text-green-600 dark:text-green-400"
                          : "text-light-text-secondary dark:text-dark-text-secondary"
                    }
                  >
                    {cloudOnline === null
                      ? "Checking…"
                      : cloudOnline && cloudSecretMismatch
                        ? "Re-pair needed"
                        : cloudOnline
                          ? "Online"
                          : "Offline"}
                  </span>
                </span>
              </div>
              <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary mt-0.5">
                Keeps your channels working 24/7 when this computer is off.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 ml-3">
            <button
              onClick={() => setActiveGuide('cloud')}
              className="px-3 py-1.5 rounded-lg text-xs font-medium font-family-satoshi border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-secondary dark:text-dark-text-secondary hover:bg-gray-50 dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors"
              title="Open Setup Guide"
            >
              Setup Guide
            </button>
            <button
              onClick={() => setShowCloudPair(true)}
              className="w-24 py-1.5 rounded-lg text-xs font-medium font-family-satoshi cursor-pointer transition-colors border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-[#e0e0e0] dark:hover:bg-[#2a2a2a]"
              title={cloudOnline ? "Pair a new server (rotates the sync secret)" : "Pair your server"}
            >
              {cloudOnline ? "Re-pair" : "Pair Device"}
            </button>
          </div>
        </div>
      </div>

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

        {/* WhatsApp security notice — amber info trigger + warning card */}
        <button
          onClick={() => setShowWhatsappNotice((v) => !v)}
          aria-expanded={showWhatsappNotice}
          aria-label="Which WhatsApp number should I connect?"
          className="flex items-center gap-1.5 ml-14 -mt-4 mb-2 w-fit text-xs font-family-satoshi font-medium cursor-pointer hover:opacity-80 transition-opacity"
          style={{ color: '#f59e0b' }}
        >
          <img src={InfoIcon} alt="" className="w-3 h-3 shrink-0 self-center" />
          Which number should I connect?
        </button>

        {showWhatsappNotice && (
          <div
            className="relative ml-14 mb-3 rounded-xl p-4 pr-9 font-family-satoshi animate-fade-in"
            style={{
              backgroundColor: isDark ? 'rgba(120, 53, 15, 0.35)' : 'rgba(254, 243, 199, 0.55)',
              border: `1px solid ${isDark ? 'rgba(245, 158, 11, 0.45)' : 'rgba(245, 158, 11, 0.55)'}`,
              color: isDark ? '#fcd34d' : '#92400e',
            }}
          >
            <button
              onClick={() => setShowWhatsappNotice(false)}
              aria-label="Dismiss"
              className="absolute top-2.5 right-2.5 opacity-70 hover:opacity-100 cursor-pointer transition-opacity"
            >
              <svg className="w-4 h-4 rotate-45" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 5v14M5 12h14" />
              </svg>
            </button>
            <p className="text-xs leading-relaxed">
              For your safety, connect a WhatsApp number that <strong>only you use</strong>, a personal one that nobody else messages. WhatsApp has no official integration, so Crux links your account through Baileys (a linked-device session). That means anyone who messages this number is talking to your agent and could read your data. We know this isn't ideal, and we're actively working on a more secure solution and will ship it soon.
            </p>
          </div>
        )}

        {/* Telegram row — faded + action buttons hidden when the kill switch is off */}
        <div className={`flex items-center justify-between py-3 ${!telegramAvailable ? 'opacity-50' : ''}`}>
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
          {telegramAvailable && (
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
          )}
        </div>

        {/* Telegram unavailable notice — amber trigger + reason card, mirrors the
            WhatsApp pattern. Kept OUTSIDE the faded row so it stays fully legible. */}
        {!telegramAvailable && (
          <>
            <button
              type="button"
              onClick={() => setShowTelegramNotice((v) => !v)}
              aria-expanded={showTelegramNotice}
              aria-label="Why is Telegram unavailable?"
              className="relative z-10 flex items-center gap-1.5 ml-14 -mt-3 mb-2 w-fit text-xs font-family-satoshi font-medium cursor-pointer hover:opacity-80 transition-opacity"
              style={{ color: '#f59e0b' }}
            >
              <img src={InfoIcon} alt="" className="w-3 h-3 shrink-0 self-center" />
              Currently unavailable
            </button>

            {showTelegramNotice && (
              <div
                className="relative ml-14 mb-3 rounded-xl p-4 pr-9 font-family-satoshi animate-fade-in"
                style={{
                  backgroundColor: isDark ? 'rgba(120, 53, 15, 0.35)' : 'rgba(254, 243, 199, 0.55)',
                  border: `1px solid ${isDark ? 'rgba(245, 158, 11, 0.45)' : 'rgba(245, 158, 11, 0.55)'}`,
                  color: isDark ? '#fcd34d' : '#92400e',
                }}
              >
                <button
                  onClick={() => setShowTelegramNotice(false)}
                  aria-label="Dismiss"
                  className="absolute top-2.5 right-2.5 opacity-70 hover:opacity-100 cursor-pointer transition-opacity"
                >
                  <svg className="w-4 h-4 rotate-45" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 5v14M5 12h14" />
                  </svg>
                </button>
                <p className="text-xs leading-relaxed">
                  Telegram is temporarily unavailable. Local ISPs in your region are currently blocking Telegram, so the Crux bot can't reach it from here. This is a temporary restriction expected to lift around June 26 — once access is restored, Telegram reconnects automatically and you can link it again. Nothing has been removed and your setup is preserved. WhatsApp, Discord, and Email are unaffected.
                </p>
              </div>
            )}
          </>
        )}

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

        <div className="flex items-center justify-between py-3">
          <div className="flex items-center gap-4">
            <div
              className="w-10 h-10 rounded-lg flex items-center justify-center"
              style={{
                backgroundColor: isDark ? '#1e1e1e' : '#ffffff',
                boxShadow: !isDark ? '0 1px 4px rgba(0,0,0,0.10)' : undefined,
              }}
            >
              <img src={EmailIcon} alt="Email" className="w-6 h-6" />
            </div>
            <span className="text-sm font-family-satoshi font-medium text-light-text-primary dark:text-white">
              Email
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setActiveGuide('email')}
              className="px-3 py-1.5 rounded-lg text-xs font-medium font-family-satoshi border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-secondary dark:text-dark-text-secondary hover:bg-gray-50 dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors"
              title="Open Setup Guide"
            >
              Setup Guide
            </button>
            <button
              onClick={async () => {
                if (emailLinked) {
                  setEmailDisconnecting(true);
                  try {
                    await channelsApi.post("/channels/email/disconnect");
                    setEmailLinked(false);
                    broadcastChannelsChanged();
                    showToast("Disconnected", "error");
                  } catch {}
                  setEmailDisconnecting(false);
                } else {
                  setShowEmailConnect(true);
                }
              }}
              disabled={emailDisconnecting}
              className={`w-24 py-1.5 rounded-lg text-xs font-medium font-family-satoshi cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed border ${
                emailLinked
                  ? "border-red-500 text-red-500 hover:bg-red-100 dark:hover:bg-red-500/10"
                  : "border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-[#e0e0e0] dark:hover:bg-[#2a2a2a]"
              }`}
            >
              {emailDisconnecting ? "..." : emailLinked ? "Disconnect" : "Connect"}
            </button>
          </div>
        </div>
      </div>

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

      <EmailConnectModal
        isOpen={showEmailConnect}
        onClose={() => setShowEmailConnect(false)}
        onConnected={() => {
          setEmailLinked(true);
          broadcastChannelsChanged();
          showToast("Connected");
        }}
      />

      <CloudAgentPairingModal
        isOpen={showCloudPair}
        onClose={() => {
          setShowCloudPair(false);
          // Closing mid-pair is fine — the code stays valid; the status poll
          // flips the card to Online whenever the container claims it.
          loadCloudStatus();
        }}
        onConnected={() => {
          setCloudOnline(true);
          showToast("Crux Cloud connected");
        }}
      />

      {activeGuide && (
        <ConnectorSetupGuideSheet
          isOpen={!!activeGuide}
          onClose={() => setActiveGuide(null)}
          title={REMOTE_GUIDES[activeGuide].title}
          markdownUrl={REMOTE_GUIDES[activeGuide].markdownUrl}
          subtitle={REMOTE_GUIDES[activeGuide].subtitle}
          ariaLabel={REMOTE_GUIDES[activeGuide].ariaLabel}
          replacements={REMOTE_GUIDES[activeGuide].replacements}
        />
      )}
    </div>
  );
};

export default memo(RemoteSettings);
