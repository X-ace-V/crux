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
import WhatsAppQRModal from "./WhatsAppQRModal";
import BotPairModal from "./BotPairModal";
import EmailConnectModal from "./EmailConnectModal";
import ConnectorSetupGuideSheet from "./ConnectorSetupGuideSheet";
import { channelsApi, broadcastChannelsChanged, onChannelsChanged, fetchChannelsStatus, type ChannelStatus, type ChannelsStatus } from "../../api/channelsClient";
import whatsappGuideUrl from "../../content/whatsapp-setup-guide.md?url";
import telegramGuideUrl from "../../content/telegram-setup-guide.md?url";
import discordGuideUrl from "../../content/discord-setup-guide.md?url";
import emailGuideUrl from "../../content/email-setup-guide.md?url";
import { getCached, setCached } from "../../lib/settingsCache";

type RemoteGuideId = 'whatsapp' | 'telegram' | 'discord' | 'email';

const REMOTE_GUIDES: Record<
  RemoteGuideId,
  { title: string; markdownUrl: string; subtitle: string; ariaLabel: string }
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
    subtitle: 'Run your own Telegram bot.',
    ariaLabel: 'Telegram Setup Guide',
  },
  discord: {
    title: 'Connect Guide',
    markdownUrl: discordGuideUrl,
    subtitle: 'Run your own Discord bot.',
    ariaLabel: 'Discord Setup Guide',
  },
  email: {
    title: 'Connect Guide',
    markdownUrl: emailGuideUrl,
    subtitle: 'Give your agent its own mailbox.',
    ariaLabel: 'Email Setup Guide',
  },
};

const PAIR_BUTTON_CLASS = "w-16 py-1.5 rounded-lg text-xs font-medium font-family-satoshi cursor-pointer transition-colors border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-[#e0e0e0] dark:hover:bg-[#2a2a2a]";

const channelDetail = (s?: ChannelStatus): { text: string; error: boolean } | null => {
  if (!s?.configured) return null;
  if (s.state === 'error') return { text: s.error || 'Error', error: true };
  if (s.state === 'connecting') return { text: 'Connecting...', error: false };
  const who = s.botUsername ? `@${s.botUsername}` : s.address || '';
  if (s.allowlist?.length) return { text: `${who} · accepts mail from ${s.allowlist.join(', ')}`, error: false };
  if (s.paired === false) return { text: `${who} · not paired yet`, error: false };
  // Display names are sender-chosen; the handle and id are what identify the account.
  const ids = [s.pairedHandle, s.pairedId && `id ${s.pairedId}`].filter(Boolean).join(', ');
  const paired = [s.pairedName, ids && `(${ids})`].filter(Boolean).join(' ');
  return { text: paired ? `${who} · paired with ${paired}` : who || 'Connected', error: false };
};

const ChannelLabel = ({ name, status }: { name: string; status?: ChannelStatus }) => {
  const detail = channelDetail(status);
  return (
    <div className="flex flex-col">
      <span className="text-sm font-family-satoshi font-medium text-light-text-primary dark:text-white">{name}</span>
      {detail && (
        <span className={`text-xs font-family-satoshi ${detail.error ? 'text-red-500' : 'text-light-text-secondary dark:text-dark-text-secondary'}`}>
          {detail.text}
        </span>
      )}
    </div>
  );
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
  // Channel link states are cached (in memory): instant on revisit, no per-visit
  // re-fetch. They only reload on a link/unlink (via the onChannelsChanged event).
  const [whatsappConnected, setWhatsappConnected] = useState(() => !!getCached<ChannelsStatus>("settings:channels")?.whatsapp?.configured);
  const [whatsappDisconnecting, setWhatsappDisconnecting] = useState(false);
  const [showTelegramQR, setShowTelegramQR] = useState(false);
  const [telegramLinked, setTelegramLinked] = useState(() => !!getCached<ChannelsStatus>("settings:channels")?.telegram?.configured);
  const [telegramUnlinking, setTelegramUnlinking] = useState(false);
  const [showDiscordLink, setShowDiscordLink] = useState(false);
  const [discordLinked, setDiscordLinked] = useState(() => !!getCached<ChannelsStatus>("settings:channels")?.discord?.configured);
  const [discordUnlinking, setDiscordUnlinking] = useState(false);
  const [showEmailConnect, setShowEmailConnect] = useState(false);
  const [emailLinked, setEmailLinked] = useState(() => !!getCached<ChannelsStatus>("settings:channels")?.email?.configured);
  const [emailDisconnecting, setEmailDisconnecting] = useState(false);

  const [activeGuide, setActiveGuide] = useState<RemoteGuideId | null>(null);
  const [showWhatsappNotice, setShowWhatsappNotice] = useState(false);

  const [channels, setChannels] = useState<ChannelsStatus>(() => getCached<ChannelsStatus>("settings:channels") ?? {});

  const loadChannelStatus = useCallback(async () => {
    try {
      const data = await fetchChannelsStatus();
      setChannels(data);
      setCached("settings:channels", data);
      setWhatsappConnected(!!data.whatsapp?.configured);
      setTelegramLinked(!!data.telegram?.configured);
      setDiscordLinked(!!data.discord?.configured);
      setEmailLinked(!!data.email?.configured);
    } catch { /* non-critical */ }
  }, []);

  useEffect(() => {
    // Cached state renders instantly; the fetch refreshes connection errors.
    loadChannelStatus();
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
            {toast.type !== 'success' && (
              <svg className="w-4.5 h-4.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4.5c-.77-.833-2.694-.833-3.464 0L3.34 16.5c-.77.833.192 2.5 1.732 2.5z" />
              </svg>
            )}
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
                    await channelsApi.delete("/channels/whatsapp");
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
              {whatsappDisconnecting ? <span className="shimmer-red">Disconnecting</span> : whatsappConnected ? "Disconnect" : "Connect"}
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
            <ChannelLabel name="Telegram" status={channels.telegram} />
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setActiveGuide('telegram')}
              className="px-3 py-1.5 rounded-lg text-xs font-medium font-family-satoshi border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-secondary dark:text-dark-text-secondary hover:bg-gray-50 dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors"
              title="Open Setup Guide"
            >
              Setup Guide
            </button>
            {telegramLinked && !channels.telegram?.paired && channels.telegram?.state === 'connected' && (
              <button onClick={() => setShowTelegramQR(true)} className={PAIR_BUTTON_CLASS}>Pair</button>
            )}
            <button
              onClick={async () => {
                if (telegramLinked) {
                  setTelegramUnlinking(true);
                  try {
                    await channelsApi.delete("/channels/telegram");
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
              {telegramUnlinking ? <span className="shimmer-red">Disconnecting</span> : telegramLinked ? "Disconnect" : "Connect"}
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
            <ChannelLabel name="Discord" status={channels.discord} />
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setActiveGuide('discord')}
              className="px-3 py-1.5 rounded-lg text-xs font-medium font-family-satoshi border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-secondary dark:text-dark-text-secondary hover:bg-gray-50 dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors"
              title="Open Setup Guide"
            >
              Setup Guide
            </button>
            {discordLinked && !channels.discord?.paired && channels.discord?.state === 'connected' && (
              <button onClick={() => setShowDiscordLink(true)} className={PAIR_BUTTON_CLASS}>Pair</button>
            )}
            <button
              onClick={async () => {
                if (discordLinked) {
                  setDiscordUnlinking(true);
                  try {
                    await channelsApi.delete("/channels/discord");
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
              {discordUnlinking ? <span className="shimmer-red">Disconnecting</span> : discordLinked ? "Disconnect" : "Connect"}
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
            <ChannelLabel name="Email" status={channels.email} />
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
                    await channelsApi.delete("/channels/email");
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
              {emailDisconnecting ? <span className="shimmer-red">Disconnecting</span> : emailLinked ? "Disconnect" : "Connect"}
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

      <BotPairModal
        channel="telegram"
        isOpen={showTelegramQR}
        configured={telegramLinked}
        onClose={() => { setShowTelegramQR(false); loadChannelStatus(); }}
        onPaired={() => {
          broadcastChannelsChanged();
          showToast("Paired");
        }}
      />

      <BotPairModal
        channel="discord"
        isOpen={showDiscordLink}
        configured={discordLinked}
        onClose={() => { setShowDiscordLink(false); loadChannelStatus(); }}
        onPaired={() => {
          broadcastChannelsChanged();
          showToast("Paired");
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

      {activeGuide && (
        <ConnectorSetupGuideSheet
          isOpen={!!activeGuide}
          onClose={() => setActiveGuide(null)}
          title={REMOTE_GUIDES[activeGuide].title}
          markdownUrl={REMOTE_GUIDES[activeGuide].markdownUrl}
          subtitle={REMOTE_GUIDES[activeGuide].subtitle}
          ariaLabel={REMOTE_GUIDES[activeGuide].ariaLabel}
        />
      )}
    </div>
  );
};

export default memo(RemoteSettings);
