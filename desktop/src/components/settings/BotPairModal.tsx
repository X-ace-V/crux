/**
 * Connect the user's own Telegram / Discord bot to the local backend, then pair it:
 * paste the bot token, get a one-time code, send `/pair <code>` to the bot.
 * Only the account that sends the code can talk to the agent.
 */

import { useState, useEffect, useRef, useCallback, memo } from "react";
import { QRCodeSVG } from "qrcode.react";
import TelegramIcon from "../../assets/telegram.svg";
import DiscordIcon from "../../assets/discord.svg";
import { channelsApi } from "../../api/channelsClient";
import { extractErrorMessage } from "../../utils/errors";
import { openExternalUrl } from "../../utils/openExternal";

export type BotChannel = "telegram" | "discord";

const META: Record<BotChannel, { name: string; icon: string; color: string; tokenHint: string; placeholder: string }> = {
  telegram: {
    name: "Telegram",
    icon: TelegramIcon,
    color: "#229ED9",
    tokenHint: "Create a bot with @BotFather in Telegram (/newbot) and paste the token it sends you.",
    placeholder: "123456789:AAH...",
  },
  discord: {
    name: "Discord",
    icon: DiscordIcon,
    color: "#5865F2",
    tokenHint: "In the Discord Developer Portal: New Application > Bot > Reset Token, turn on Message Content Intent, then paste the token here.",
    placeholder: "Bot token",
  },
};

const POLL_INTERVAL = 2000;

interface BotPairModalProps {
  channel: BotChannel;
  isOpen: boolean;
  // Bot token already saved; skip straight to pairing.
  configured: boolean;
  onClose: () => void;
  onPaired: () => void;
}

type Step = "token" | "code" | "paired";

const BotPairModal = ({ channel, isOpen, configured, onClose, onPaired }: BotPairModalProps) => {
  const meta = META[channel];
  const [step, setStep] = useState<Step>("token");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState<{ code: string; expiresAt: number; botUsername: string; botId?: string } | null>(null);
  const [now, setNow] = useState(Date.now());
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const onPairedRef = useRef(onPaired);
  useEffect(() => { onPairedRef.current = onPaired; }, [onPaired]);

  const stopPolling = () => {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = null;
  };

  const requestCode = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const { data } = await channelsApi.post(`/channels/${channel}/pairing-code`);
      setCode(data);
      setStep("code");
      stopPolling();
      pollRef.current = setInterval(async () => {
        try {
          const { data: status } = await channelsApi.get("/channels/status");
          if (status?.[channel]?.paired) {
            stopPolling();
            setStep("paired");
            onPairedRef.current();
          }
        } catch { /* keep polling */ }
      }, POLL_INTERVAL);
    } catch (err) {
      setError(extractErrorMessage(err, "Could not create a pairing code"));
    } finally {
      setBusy(false);
    }
  }, [channel]);

  useEffect(() => {
    if (!isOpen) return;
    setToken("");
    setError(null);
    setCode(null);
    setStep("token");
    if (configured) void requestCode();
    return () => {
      stopPolling();
      // Closing the window revokes any code still pending (no-op once used).
      channelsApi.delete(`/channels/${channel}/pairing-code`).catch(() => {});
    };
  }, [isOpen, configured, requestCode, channel]);

  useEffect(() => {
    if (step !== "code") return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [step]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && isOpen) onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  const connect = async () => {
    setBusy(true);
    setError(null);
    try {
      await channelsApi.post(`/channels/${channel}/connect`, { botToken: token.trim() });
      setToken("");
      await requestCode();
    } catch (err) {
      setError(extractErrorMessage(err, `Could not connect the ${meta.name} bot`));
    } finally {
      setBusy(false);
    }
  };

  if (!isOpen) return null;

  const expired = code ? code.expiresAt <= now : false;
  const minutesLeft = code ? Math.max(0, Math.ceil((code.expiresAt - now) / 60000)) : 0;
  const pairCommand = code ? `/pair ${code.code}` : "";
  // Telegram deep link sends `/start <code>` to the bot, which also pairs.
  const tgLink = code && channel === "telegram" ? `tg://resolve?domain=${code.botUsername}&start=${code.code}` : null;
  // To DM a bot you must share a server with it; this adds it to one of yours (no permissions).
  const discordInvite = code?.botId && channel === "discord" ? `https://discord.com/oauth2/authorize?client_id=${code.botId}&scope=bot&permissions=0` : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" onClick={onClose}>
      <div className="absolute inset-0 bg-black/60" />
      <div
        className="glass-surface relative w-full max-w-sm mx-4 rounded-2xl bg-light-bg dark:bg-dark-input border border-light-sidebar-stroke dark:border-dark-sidebar-stroke p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={`Connect ${meta.name}`}
      >
        <div className="flex items-center gap-3 mb-5">
          <img src={meta.icon} alt="" className="w-7 h-7" />
          <div>
            <h2 className="text-lg font-semibold text-light-text-primary dark:text-white font-family-satoshi">
              Connect {meta.name}
            </h2>
            <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
              {step === "token" ? "Use your own bot" : step === "code" ? "Pair your account with the bot" : "Paired"}
            </p>
          </div>
        </div>

        {step === "token" && (
          <div className="space-y-3">
            <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">{meta.tokenHint}</p>
            <input
              type="password"
              autoFocus
              value={token}
              onChange={(e) => setToken(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && token.trim() && !busy) void connect(); }}
              placeholder={meta.placeholder}
              aria-label={`${meta.name} bot token`}
              className="w-full px-3 py-2 rounded-lg text-sm font-family-satoshi bg-white dark:bg-[#2a2a2a] border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white outline-none"
            />
            <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
              The token is stored encrypted on this computer. The bot runs inside Crux.
            </p>
          </div>
        )}

        {step === "code" && code && (
          <div className="flex flex-col items-center gap-3">
            {tgLink && !expired && (
              <div className="p-3 rounded-xl bg-white">
                <QRCodeSVG value={tgLink} size={160} level="M" bgColor="#ffffff" fgColor="#000000" />
              </div>
            )}
            <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi text-center">
              {channel === "telegram"
                ? <>Open <span className="font-medium">@{code.botUsername}</span> in Telegram (scan or tap below), or send it:</>
                : <>Send a direct message to <span className="font-medium">{code.botUsername}</span> in Discord:</>}
            </p>
            <code className="px-3 py-2 rounded-lg text-base font-mono tracking-wider bg-white dark:bg-[#2a2a2a] text-light-text-primary dark:text-white select-all">
              {pairCommand}
            </code>
            {tgLink && !expired && (
              <button
                type="button"
                onClick={() => openExternalUrl(tgLink)}
                className="text-sm font-medium font-family-satoshi hover:underline cursor-pointer bg-transparent border-0"
                style={{ color: meta.color }}
              >
                Open in Telegram
              </button>
            )}
            {discordInvite && !expired && (
              <button
                type="button"
                onClick={() => openExternalUrl(discordInvite)}
                className="text-sm font-medium font-family-satoshi hover:underline cursor-pointer bg-transparent border-0"
                style={{ color: meta.color }}
              >
                Add the bot to your server first (needed to DM it)
              </button>
            )}
            <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi text-center">
              {expired ? "This code expired." : `Works once, expires in ${minutesLeft} min. Waiting for your message...`}
            </p>
            {expired && (
              <button
                type="button"
                onClick={() => void requestCode()}
                disabled={busy}
                className="text-sm font-medium font-family-satoshi hover:underline cursor-pointer bg-transparent border-0"
                style={{ color: meta.color }}
              >
                Get a new code
              </button>
            )}
          </div>
        )}

        {step === "paired" && (
          <p className="text-sm font-medium font-family-satoshi text-center py-6" style={{ color: meta.color }}>
            Paired. Messages from your account now reach your Crux agent.
          </p>
        )}

        {error && (
          <p className="mt-3 text-xs text-red-600 dark:text-red-400 font-family-satoshi" role="alert">{error}</p>
        )}

        <div className="flex justify-end gap-2 mt-5">
          <button
            onClick={onClose}
            className="px-5 py-2.5 rounded-xl text-sm font-medium border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-gray-50 dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors font-family-satoshi"
          >
            {step === "paired" ? "Done" : "Cancel"}
          </button>
          {step === "token" && (
            <button
              onClick={() => void connect()}
              disabled={!token.trim() || busy}
              className="px-5 py-2.5 rounded-xl text-sm font-medium text-white cursor-pointer transition-colors font-family-satoshi disabled:opacity-50 disabled:cursor-not-allowed"
              style={{ backgroundColor: meta.color }}
            >
              {busy ? "Connecting..." : "Connect"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default memo(BotPairModal);
