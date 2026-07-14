/** Telegram linking modal — shows the bot QR code and polls until the account is linked. */

import { useState, useEffect, useRef, useCallback, memo} from "react";
import { QRCodeSVG } from "qrcode.react";
import TelegramIcon from "../../assets/telegram.svg";
import { channelsApi } from '../../api/channelsClient';
import { extractErrorMessage } from '../../utils/errors';
import { openExternalUrl } from '../../utils/openExternal';

const POLL_INTERVAL = 2000;
const TELEGRAM_BLUE = "#229ED9";

interface TelegramQRModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConnected: () => void;
}

type ModalStatus = "loading" | "ready" | "linked" | "error";

const TelegramQRModal = ({ isOpen, onClose, onConnected }: TelegramQRModalProps) => {
  const [botLink, setBotLink] = useState<string | null>(null);
  const [botUsername, setBotUsername] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [status, setStatus] = useState<ModalStatus>("loading");
  const [error, setError] = useState<string | null>(null);

  // tg:// resolves inside the Telegram app itself — no request to t.me, which
  // several ISPs DNS-block (t.me dies while api.telegram.org works). The QR
  // and primary button use it; the https://t.me link stays as a fallback for
  // machines without the Telegram app installed.
  const tgDeepLink = botUsername ? `tg://resolve?domain=${botUsername}` : null;

  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mountedRef = useRef(true);

  // Stash callbacks in refs so callers can pass inline arrow functions without
  // thrashing our effects (parent re-renders → new ref → effect re-runs →
  // fetchBotLink fires → /link/me + /qr storm). Refs keep the latest callbacks
  // without becoming effect deps.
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

  const fetchBotLink = useCallback(async () => {
    setStatus("loading");
    setError(null);
    setBotLink(null);
    setBotUsername(null);
    setDisplayName(null);
    stopPolling();

    try {
      // Check if already linked
      try {
        const { data: meData } = await channelsApi.get("/channels/telegram/link/me");
        if (meData.linked) {
          setDisplayName(meData.telegramDisplayName || null);
          setStatus("linked");
          onConnectedRef.current();
          return;
        }
      } catch {
        // not linked, continue
      }

      // Get bot username for QR code (plain link, no deep-link token)
      let { data } = await channelsApi.get("/channels/telegram/qr");

      // Bot not yet running — lazily start it. /connect is idempotent on the
      // backend (shared bot model): if it's already alive, returns the existing
      // botUsername without disrupting other linked users.
      if (!data.botLink || data.status !== "connected") {
        try {
          const { data: connectData } = await channelsApi.post("/channels/telegram/connect");
          if (connectData?.botUsername) {
            data = {
              botUsername: connectData.botUsername,
              botLink: `https://t.me/${connectData.botUsername}`,
              status: "connected",
            };
          }
        } catch (err: unknown) {
          setStatus("error");
          setError(extractErrorMessage(err, "Failed to start Telegram bot. Please try again."));
          return;
        }
      }

      if (!data.botLink || data.status !== "connected") {
        setStatus("error");
        setError("Telegram bot is not connected. Start the bot first.");
        return;
      }

      setBotLink(data.botLink);
      setBotUsername(data.botUsername || null);
      setStatus("ready");
    } catch {
      setStatus("error");
      setError("Failed to connect to backend. Is the server running?");
    }
    // No deps — onConnected is read via ref to avoid re-render thrash from parents
    // passing inline callbacks. Stable identity keeps the open/poll effects stable.
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    mountedRef.current = true;
    fetchBotLink();
    return () => {
      mountedRef.current = false;
      stopPolling();
    };
  }, [isOpen, fetchBotLink]);

  // Poll /link/me to detect when the user completes auth in the browser
  useEffect(() => {
    if (status !== "ready") {
      stopPolling();
      return;
    }

    pollRef.current = setInterval(async () => {
      if (!mountedRef.current) return;
      try {
        const { data } = await channelsApi.get("/channels/telegram/link/me");
        if (data.linked) {
          setStatus("linked");
          setDisplayName(data.telegramDisplayName || null);
          onConnectedRef.current();
        }
      } catch {
        // ignore poll errors
      }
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
          <img src={TelegramIcon} alt="Telegram" className="w-7 h-7" />
          <div>
            <h2 className="text-lg font-semibold text-light-text-primary dark:text-white font-family-satoshi">
              Connect Telegram
            </h2>
            <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
              Open the bot and press Start to link
            </p>
          </div>
        </div>

        <div className="flex flex-col items-center">
          {status === "loading" && (
            <div className="w-52 h-52 rounded-xl bg-white dark:bg-[#2a2a2a] flex items-center justify-center">
              <div
                className="w-8 h-8 border-2 rounded-full animate-spin"
                style={{
                  borderColor: "rgba(0,0,0,0.1)",
                  borderTopColor: TELEGRAM_BLUE,
                }}
              />
            </div>
          )}

          {status === "ready" && botLink && (
            <>
              <div className="p-4 rounded-xl bg-white">
                <QRCodeSVG
                  value={tgDeepLink ?? botLink}
                  size={200}
                  level="M"
                  bgColor="#ffffff"
                  fgColor="#000000"
                />
              </div>
              <div className="mt-4 space-y-2">
                <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi text-center">
                  Scan the QR code or tap below, then press Start in the bot
                </p>
                <button
                  type="button"
                  onClick={() => openExternalUrl(tgDeepLink ?? botLink)}
                  className="block w-full text-sm font-medium font-family-satoshi text-center hover:underline cursor-pointer bg-transparent border-0"
                  style={{ color: TELEGRAM_BLUE }}
                >
                  Open in Telegram
                </button>
                <button
                  type="button"
                  onClick={() => openExternalUrl(botLink)}
                  className="block w-full text-xs font-family-satoshi text-center hover:underline cursor-pointer bg-transparent border-0 text-light-text-secondary dark:text-dark-text-secondary"
                >
                  Open t.me in browser instead
                </button>
                {botUsername && (
                  <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi text-center">
                    Or search <span className="font-medium">@{botUsername}</span> in Telegram and press Start
                  </p>
                )}
              </div>
            </>
          )}

          {status === "linked" && (
            <div className="w-52 h-52 rounded-xl flex flex-col items-center justify-center gap-3" style={{ backgroundColor: `${TELEGRAM_BLUE}15` }}>
              <svg className="w-12 h-12" fill="none" viewBox="0 0 24 24" stroke={TELEGRAM_BLUE} strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
              <p className="text-sm font-medium font-family-satoshi" style={{ color: TELEGRAM_BLUE }}>
                Connected!
              </p>
              {displayName && (
                <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
                  Linked as {displayName}
                </p>
              )}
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

export default memo(TelegramQRModal);
