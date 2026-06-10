/**
 * Crux Cloud pairing modal — generates a one-time pairing code on the local
 * backend and shows the complete `docker run` command (code embedded, one
 * copy-paste). Polls until the container claims the code, then CLOSES
 * ITSELF: the Remote card flips to Online and a toast confirms. No success
 * screen, no extra click. Mirrors DiscordLinkModal's state machine pattern.
 */

import { useState, useEffect, useRef, useCallback, memo } from "react";
import { useTheme } from "../../context/ThemeContext";
import CloudAgentIcon from "../../assets/cloud-agent.svg";
import CopyButton from "../common/CopyButton";
import api from "../../api/axiosClient";

const POLL_INTERVAL = 3000;

// Single source for the published image name — also passed into the setup
// guide markdown as {dockerImage}.
export const CLOUD_AGENT_DOCKER_IMAGE = "ghcr.io/x-ace-v/crux-cloud:latest";

export const buildDockerCommand = (code: string): string =>
  [
    "docker run -d --name crux-cloud --restart=always",
    "-v crux-data:/data",
    `-e CRUX_PAIR_CODE=${code}`,
    CLOUD_AGENT_DOCKER_IMAGE,
  ].join(" \\\n  ");

interface CloudAgentPairingModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConnected: () => void;
}

type ModalStatus = "loading" | "ready" | "expired" | "error";

const formatRemaining = (ms: number): string => {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
};

const CloudAgentPairingModal = ({ isOpen, onClose, onConnected }: CloudAgentPairingModalProps) => {
  const { theme } = useTheme();
  const isDark = theme === "dark";
  // The user's chosen accent drives the decorative chrome (spinner, pulse
  // dot). Buttons stay in the app's neutral bordered style: dark-default's
  // accent is pure white, so accent-filled buttons would lose their labels.
  const accent = isDark ? "var(--color-accent-dark)" : "var(--color-accent)";

  const [status, setStatus] = useState<ModalStatus>("loading");
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState<string>("");
  const [expiresAt, setExpiresAt] = useState<number>(0);
  const [remainingMs, setRemainingMs] = useState<number>(0);

  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mountedRef = useRef(true);
  // One pairing per modal open. React StrictMode double-mounts effects in dev,
  // and every pairing/start rotates the pending secret server-side — firing it
  // twice would display one code while a different one is registered.
  const initedForOpenRef = useRef(false);

  // Refs for parent callbacks — same render-thrash guard as DiscordLinkModal.
  const onConnectedRef = useRef(onConnected);
  const onCloseRef = useRef(onClose);
  useEffect(() => { onConnectedRef.current = onConnected; }, [onConnected]);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);

  const stopTimers = () => {
    if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
    if (tickRef.current) { clearInterval(tickRef.current); tickRef.current = null; }
  };

  const init = useCallback(async () => {
    setStatus("loading");
    setError(null);
    setCode("");
    stopTimers();
    try {
      const { data } = await api.post("/cloud/pairing/start");
      if (!mountedRef.current) return;
      if (!data?.code) throw new Error("no code returned");
      setCode(data.code);
      setExpiresAt(typeof data.expiresAt === "number" ? data.expiresAt : Date.now() + 15 * 60 * 1000);
      setStatus("ready");
    } catch (err: any) {
      if (!mountedRef.current) return;
      const serverError = err?.response?.data?.error;
      setStatus("error");
      setError(serverError || "Could not create a pairing code. Check your connection and try again.");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!isOpen) {
      initedForOpenRef.current = false;
      return;
    }
    mountedRef.current = true;
    if (!initedForOpenRef.current) {
      initedForOpenRef.current = true;
      init();
    }
    return () => {
      mountedRef.current = false;
      stopTimers();
    };
  }, [isOpen, init]);

  // While the command is showing: poll for the container coming online and
  // tick the expiry countdown. On success the modal dismisses itself — the
  // toast + card state in RemoteSettings are the confirmation.
  useEffect(() => {
    if (status !== "ready") {
      stopTimers();
      return;
    }

    pollRef.current = setInterval(async () => {
      if (!mountedRef.current) return;
      try {
        const { data } = await api.get("/cloud/status");
        // Success = THIS pairing was claimed (pending secret promoted) and
        // the container is connected. cloudOnline alone is not enough: during
        // a re-pair the OLD container is online the whole time and the modal
        // would close before the user could copy the new command.
        const claimed = data?.pendingPairing === false || data?.secretStatus === "promoted";
        if (data?.cloudOnline && claimed) {
          stopTimers();
          onConnectedRef.current();
          onCloseRef.current();
        }
      } catch { /* ignore — next poll retries */ }
    }, POLL_INTERVAL);

    tickRef.current = setInterval(() => {
      if (!mountedRef.current) return;
      const left = expiresAt - Date.now();
      setRemainingMs(left);
      if (left <= 0) setStatus("expired");
    }, 1000);
    setRemainingMs(expiresAt - Date.now());

    return stopTimers;
  }, [status, expiresAt]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) onCloseRef.current();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen]);

  if (!isOpen) return null;

  const dockerCommand = code ? buildDockerCommand(code) : "";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" onClick={onClose}>
      <div className="absolute inset-0 bg-black/60" />

      <div
        className="glass-surface relative w-full max-w-lg mx-4 rounded-2xl bg-light-bg dark:bg-dark-input border border-light-sidebar-stroke dark:border-dark-sidebar-stroke p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 mb-5">
          <img src={CloudAgentIcon} alt="Crux Cloud" className="w-7 h-7" />
          <div>
            <h2 className="text-lg font-semibold text-light-text-primary dark:text-white font-family-satoshi">
              Pair Crux Cloud
            </h2>
            <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
              Run Crux 24/7 on your own Linux server
            </p>
          </div>
        </div>

        <div className="flex flex-col items-center">
          {status === "loading" && (
            <div className="w-full py-16 rounded-xl bg-white dark:bg-[#2a2a2a] flex items-center justify-center">
              <div
                className="w-8 h-8 border-2 rounded-full animate-spin"
                style={{ borderColor: "rgba(0,0,0,0.1)", borderTopColor: accent }}
              />
            </div>
          )}

          {status === "ready" && (
            <div className="w-full space-y-4">
              <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
                Run this on your server. That's the whole setup: your API keys
                travel encrypted, and the code works once and expires in{" "}
                <span className="font-semibold text-light-text-primary dark:text-white">{formatRemaining(remainingMs)}</span>.
              </p>

              {/* Theme-aware code block — CopyButton picks its icon by theme
                  (black in light, white in dark), so the background must
                  follow the theme too or the icon disappears into it. */}
              <div className="relative rounded-xl bg-white dark:bg-[#1a1a1a] border border-light-sidebar-stroke dark:border-dark-sidebar-stroke p-4 pr-10">
                <pre className="text-xs leading-relaxed text-light-text-primary dark:text-[#e2e8f0] font-mono whitespace-pre-wrap break-all select-all">
                  {dockerCommand}
                </pre>
                <CopyButton text={dockerCommand} className="absolute top-3 right-3" />
              </div>

              <div className="flex items-center gap-2.5 py-1">
                <div
                  className="w-2 h-2 rounded-full animate-pulse"
                  style={{ backgroundColor: accent }}
                />
                <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
                  Waiting for your server to connect. This closes by itself once it's online.
                </p>
              </div>

              <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
                Don't have Docker yet? Open the <span className="font-medium">Setup Guide</span> for
                a 2-minute walkthrough. It works on any Linux VPS, including free tiers.
              </p>
            </div>
          )}

          {status === "expired" && (
            <div className="w-full space-y-4">
              <div className="w-full py-8 rounded-xl bg-amber-50 dark:bg-amber-900/10 flex flex-col items-center justify-center gap-3 px-4">
                <svg className="w-10 h-10 text-amber-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                <p className="text-xs text-amber-600 dark:text-amber-400 font-family-satoshi text-center">
                  This pairing code expired. Generate a fresh one; the old code is now useless.
                </p>
              </div>
              <button
                onClick={init}
                className="w-full py-3 rounded-xl text-sm font-semibold font-family-satoshi cursor-pointer transition-colors border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-gray-50 dark:hover:bg-[#2a2a2a]"
              >
                Generate New Code
              </button>
            </div>
          )}

          {status === "error" && (
            <div className="w-full space-y-4">
              <div className="w-full py-8 rounded-xl bg-red-50 dark:bg-red-900/10 flex flex-col items-center justify-center gap-3 px-4">
                <svg className="w-10 h-10 text-red-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4.5c-.77-.833-2.694-.833-3.464 0L3.34 16.5c-.77.833.192 2.5 1.732 2.5z" />
                </svg>
                <p className="text-xs text-red-600 dark:text-red-400 font-family-satoshi text-center">
                  {error}
                </p>
              </div>
              <button
                onClick={init}
                className="w-full py-3 rounded-xl text-sm font-semibold font-family-satoshi cursor-pointer transition-colors border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-gray-50 dark:hover:bg-[#2a2a2a]"
              >
                Try Again
              </button>
            </div>
          )}
        </div>

        <div className="flex justify-end mt-5">
          <button
            onClick={onClose}
            className="px-5 py-2.5 rounded-xl text-sm font-medium border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-gray-50 dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors font-family-satoshi"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};

export default memo(CloudAgentPairingModal);
