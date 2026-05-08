/** Discord linking modal — initiates OAuth and polls until the account is linked. */

import { useState, useEffect, useRef, useCallback, memo} from "react";
import DiscordIcon from "../../assets/discord.svg";
import { channelsApi } from '../../api/channelsClient';
import { openExternalUrl } from "../../utils/openExternal";

const DISCORD_BLUE = "#5865F2";
const POLL_INTERVAL = 2000;

interface DiscordLinkModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConnected: () => void;
}

type ModalStatus = "loading" | "bot_offline" | "ready" | "linked" | "error";

const DiscordLinkModal = ({ isOpen, onClose, onConnected }: DiscordLinkModalProps) => {
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [status, setStatus] = useState<ModalStatus>("loading");
  const [error, setError] = useState<string | null>(null);

  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mountedRef = useRef(true);

  // Stash callbacks in refs so callers can pass inline arrow functions without
  // thrashing our effects (parent re-renders → new ref → effect re-runs →
  // init() fires → /link/me + /status + /connect storm). Same fix as
  // TelegramQRModal — refs keep the latest callbacks without becoming deps.
  const onConnectedRef = useRef(onConnected);
  const onCloseRef = useRef(onClose);
  useEffect(() => { onConnectedRef.current = onConnected; }, [onConnected]);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);

  const stopPolling = () => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  const init = useCallback(async () => {
    setStatus("loading");
    setError(null);
    setDisplayName(null);
    stopPolling();

    try {
      // Check if already linked
      try {
        const { data: meData } = await channelsApi.get("/channels/discord/link/me");
        if (meData.linked) {
          setDisplayName(meData.displayName || null);
          setStatus("linked");
          onConnectedRef.current();
          return;
        }
      } catch { /* not linked */ }

      // Check bot status, auto-connect if needed
      const { data: statusData } = await channelsApi.get("/channels/status");
      if (!statusData.discord?.connected) {
        try {
          await channelsApi.post("/channels/discord/connect");
        } catch {
          setStatus("bot_offline");
          setError("Discord bot is not configured. Add DISCORD_BOT_TOKEN to your .env file.");
          return;
        }
      }

      setStatus("ready");
    } catch {
      setStatus("error");
      setError("Failed to connect to backend. Is the server running?");
    }
    // No deps — onConnected is read via ref to avoid render thrash from parents
    // passing inline callbacks. Stable identity keeps the effects below stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    mountedRef.current = true;

    init();
    return () => {
      mountedRef.current = false;
      stopPolling();
    };
  }, [isOpen, init]);

  // Poll for link completion (in case OAuth callback redirects to a different tab)
  useEffect(() => {
    if (status !== "ready") {
      stopPolling();
      return;
    }

    pollRef.current = setInterval(async () => {
      if (!mountedRef.current) return;
      try {
        const { data } = await channelsApi.get("/channels/discord/link/me");
        if (data.linked) {
          setStatus("linked");
          setDisplayName(data.displayName || null);
          onConnectedRef.current();
        }
      } catch { /* ignore */ }
    }, POLL_INTERVAL);

    return stopPolling;
  }, [status]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) onCloseRef.current();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen]);

  // Mint the discord.com authorize URL via authenticated AJAX (cookies attach
  // to api.crux.org.in), then open that URL in the system browser. Going
  // straight to /oauth/start in the system browser would 401 — that browser
  // has no Crux session cookies.
  const startOAuth = async () => {
    try {
      const { data } = await channelsApi.get("/channels/discord/oauth/start");
      if (data?.authUrl) {
        openExternalUrl(data.authUrl);
      } else {
        setStatus("error");
        setError("Could not start Discord authorization. Please try again.");
      }
    } catch (err: any) {
      // Surface the backend's specific error — config gaps like missing
      // DISCORD_CLIENT_ID return a structured { error } body. A generic
      // "try again" message hides the actual cause and turns every release
      // smoke test into a guessing game.
      const serverError = err?.response?.data?.error;
      setStatus("error");
      setError(
        serverError
          ? `Discord authorization failed: ${serverError}`
          : "Could not start Discord authorization. Please try again."
      );
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      onClick={onClose}
    >
      <div className="absolute inset-0 bg-black/60" />

      <div
        className="glass-surface relative w-full max-w-sm mx-4 rounded-2xl bg-light-bg dark:bg-dark-input border border-light-sidebar-stroke dark:border-dark-sidebar-stroke p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 mb-5">
          <img src={DiscordIcon} alt="Discord" className="w-7 h-7" />
          <div>
            <h2 className="text-lg font-semibold text-light-text-primary dark:text-white font-family-satoshi">
              Connect Discord
            </h2>
            <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
              Link your Discord account to Crux
            </p>
          </div>
        </div>

        <div className="flex flex-col items-center">

          {status === "loading" && (
            <div className="w-52 h-52 rounded-xl bg-white dark:bg-[#2a2a2a] flex items-center justify-center">
              <div
                className="w-8 h-8 border-2 rounded-full animate-spin"
                style={{ borderColor: "rgba(0,0,0,0.1)", borderTopColor: DISCORD_BLUE }}
              />
            </div>
          )}

          {status === "bot_offline" && (
            <div className="w-full py-8 rounded-xl bg-red-50 dark:bg-red-900/10 flex flex-col items-center justify-center gap-3 px-4">
              <svg className="w-10 h-10 text-red-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4.5c-.77-.833-2.694-.833-3.464 0L3.34 16.5c-.77.833.192 2.5 1.732 2.5z" />
              </svg>
              <p className="text-xs text-red-600 dark:text-red-400 font-family-satoshi text-center">
                {error}
              </p>
            </div>
          )}

          {status === "ready" && (
            <div className="w-full space-y-4">
              <div className="w-full py-8 rounded-xl flex flex-col items-center justify-center gap-4" style={{ backgroundColor: `${DISCORD_BLUE}10` }}>
                <img src={DiscordIcon} alt="Discord" className="w-16 h-16 opacity-80" />
                <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi text-center px-4">
                  Authorize with Discord to link your account. No tokens or codes needed.
                </p>
              </div>
              <button
                onClick={startOAuth}
                className="w-full py-3 rounded-xl text-white text-sm font-semibold font-family-satoshi cursor-pointer hover:opacity-90 transition-colors"
                style={{ backgroundColor: DISCORD_BLUE }}
              >
                Authorize with Discord
              </button>
            </div>
          )}

          {status === "linked" && (
            <div className="w-52 h-52 rounded-xl flex flex-col items-center justify-center gap-3" style={{ backgroundColor: `${DISCORD_BLUE}15` }}>
              <svg className="w-12 h-12" fill="none" viewBox="0 0 24 24" stroke={DISCORD_BLUE} strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
              <p className="text-sm font-medium font-family-satoshi" style={{ color: DISCORD_BLUE }}>
                Connected!
              </p>
              {displayName && (
                <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
                  Linked as {displayName}
                </p>
              )}
              <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi text-center px-4">
                DM the bot on Discord to start chatting
              </p>
            </div>
          )}

          {status === "error" && (
            <div className="w-full py-8 rounded-xl bg-red-50 dark:bg-red-900/10 flex flex-col items-center justify-center gap-3 px-4">
              <svg className="w-10 h-10 text-red-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4.5c-.77-.833-2.694-.833-3.464 0L3.34 16.5c-.77.833.192 2.5 1.732 2.5z" />
              </svg>
              <p className="text-xs text-red-600 dark:text-red-400 font-family-satoshi text-center">
                {error}
              </p>
            </div>
          )}
        </div>

        <div className="flex justify-end mt-5">
          <button
            onClick={onClose}
            className="px-5 py-2.5 rounded-xl text-sm font-medium border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-gray-50 dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors font-family-satoshi"
          >
            {status === "linked" ? "Done" : "Cancel"}
          </button>
        </div>
      </div>
    </div>
  );
};

export default memo(DiscordLinkModal);
