/**
 * Subscription settings tab. "Bring your own subscription" (OAuth): power Crux
 * with a ChatGPT / GitHub Copilot / xAI Grok plan you already pay for instead of
 * a metered API key.
 *
 * Connect -> approve in the browser -> the engine captures the token.
 *   - ChatGPT: browser redirect (auto-captured on a localhost listener).
 *   - GitHub Copilot & Grok: device-code flow -> open the URL, enter the short
 *     code shown, approve; the engine polls and stores the token. (Grok MUST use
 *     the headless/device method; its browser method renders a paste-back code
 *     that an API-driven app can't complete.)
 */

import { useState, useEffect, useCallback, useRef, memo } from "react";
import { useTheme } from "../../context/ThemeContext";
import { useWorkspace } from "../../context/WorkspaceContext";
import {
  fetchSubscriptions,
  connectSubscriptionApi,
  completeSubscriptionApi,
  disconnectSubscriptionApi,
} from "../../api/workspaceApi";
import type { SubscriptionInfo } from "../../types/workspace";
import { openExternalUrl } from "../../utils/openExternal";
import { extractErrorMessage } from "../../utils/errors";
import { getCached, setCached } from "../../lib/settingsCache";

import OpenAIWhite from "../../assets/openai-white.svg";
import OpenAIBlack from "../../assets/openai-black.svg";
import GrokWhite from "../../assets/grok-white.svg";
import GrokBlack from "../../assets/grok-black.svg";
import GithubCopilotWhite from "../../assets/github-copilot-white.svg";
import GithubCopilotBlack from "../../assets/github-copilot-black.svg";

interface SubProvider { id: string; name: string }

// Providers that must use the headless/device-code OAuth method. Grok's browser
// method renders a paste-back code that an API-driven flow can't complete; its
// headless method gives a URL + code and the engine polls (like Copilot).
const HEADLESS_PROVIDERS = new Set(["xai"]);
const ERROR_TTL_MS = 6000;

const SubscriptionsSettings = () => {
  const { theme } = useTheme();
  const isDark = theme === "dark";

  let workspaceContext: ReturnType<typeof useWorkspace> | null = null;
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    workspaceContext = useWorkspace();
  } catch {
    // tolerate rendering outside a WorkspaceProvider
  }

  const [subs, setSubs] = useState<Record<string, SubscriptionInfo>>(
    () => getCached<Record<string, SubscriptionInfo>>("settings:subscriptions") ?? {},
  );
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [instructionsById, setInstructionsById] = useState<Record<string, string>>({});
  const [errorById, setErrorById] = useState<Record<string, string>>({});
  const abortRef = useRef<AbortController | null>(null);
  const errorTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  // Per-row error that auto-clears after a few seconds, so a transient failure
  // (e.g. a timeout) doesn't sit on the card forever.
  const setError = useCallback((id: string, msg: string) => {
    setErrorById((p) => ({ ...p, [id]: msg }));
    if (errorTimers.current[id]) clearTimeout(errorTimers.current[id]);
    if (msg) {
      errorTimers.current[id] = setTimeout(
        () => setErrorById((p) => ({ ...p, [id]: "" })),
        ERROR_TTL_MS,
      );
    }
  }, []);

  const setInstr = (id: string, msg: string) => setInstructionsById((p) => ({ ...p, [id]: msg }));

  useEffect(() => () => { Object.values(errorTimers.current).forEach(clearTimeout); }, []);

  const load = useCallback(async () => {
    try {
      const list = await fetchSubscriptions();
      const map = Object.fromEntries(list.map((s) => [s.id, s]));
      setSubs(map);
      setCached("settings:subscriptions", map);
    } catch (err) {
      console.error("[SubscriptionsSettings] Failed to load subscriptions:", err);
    }
  }, []);

  // Cold-only initial load; connect/disconnect handlers call load() to refresh.
  useEffect(() => {
    if (getCached("settings:subscriptions") === undefined) load();
  }, [load]);

  const PROVIDERS: SubProvider[] = [
    { id: "openai", name: "ChatGPT" },
    { id: "github-copilot", name: "GitHub Copilot" },
    { id: "xai", name: "Grok" },
  ];

  const iconFor = (id: string, className: string) => {
    if (id === "openai") return <img src={isDark ? OpenAIWhite : OpenAIBlack} alt="" className={className} />;
    if (id === "xai") return <img src={isDark ? GrokWhite : GrokBlack} alt="" className={className} />;
    return <img src={isDark ? GithubCopilotWhite : GithubCopilotBlack} alt="" className={className} />;
  };

  // Axios marks an aborted request with code 'ERR_CANCELED' (name 'CanceledError').
  const isCanceled = (err: any): boolean =>
    err?.code === "ERR_CANCELED" || err?.name === "CanceledError";

  const handleConnect = async (id: string) => {
    const controller = new AbortController();
    abortRef.current = controller;
    setConnectingId(id);
    setError(id, "");
    try {
      const headless = HEADLESS_PROVIDERS.has(id);
      const { url, instructions } = await connectSubscriptionApi(id, headless, controller.signal);
      if (instructions) setInstr(id, instructions);
      openExternalUrl(url);

      // Blocks while the engine awaits the browser redirect (ChatGPT) or polls
      // the device-code approval (Copilot / Grok). Cancel aborts it.
      const { connected } = await completeSubscriptionApi(id, controller.signal);
      if (connected) { await load(); workspaceContext?.notifyProvidersChanged(); }
      else setError(id, "Sign-in was not completed.");
    } catch (err: unknown) {
      if (isCanceled(err)) return;
      // May have timed out client-side even though the engine finished server-side.
      await load();
      const list = await fetchSubscriptions().catch(() => [] as SubscriptionInfo[]);
      if (list.find((s) => s.id === id)?.connected) {
        const map = Object.fromEntries(list.map((s) => [s.id, s]));
        setSubs(map);
        setCached("settings:subscriptions", map);
        workspaceContext?.notifyProvidersChanged();
      } else {
        setError(id, extractErrorMessage(err, "Could not connect. Try again."));
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setConnectingId((cur) => (cur === id ? null : cur));
      setInstr(id, "");
    }
  };

  const handleCancel = (id: string) => {
    abortRef.current?.abort();
    setConnectingId((cur) => (cur === id ? null : cur));
    setInstr(id, "");
  };

  const handleDisconnect = async (id: string) => {
    try {
      await disconnectSubscriptionApi(id);
      await load();
      workspaceContext?.notifyProvidersChanged();
    } catch (err: unknown) {
      setError(id, extractErrorMessage(err, "Could not disconnect."));
    }
  };

  return (
    <div className="relative">
      <h2 className="text-md font-semibold text-black dark:text-white font-family-satoshi mb-2">
        Subscriptions
      </h2>
      <p className="text-sm text-[#808080] dark:text-dark-text-secondary font-family-satoshi mb-8">
        Use a plan you already pay for (ChatGPT, GitHub Copilot, Grok) instead of an API key, at no extra cost
      </p>

      <div className="flex flex-col gap-4">
        {PROVIDERS.map((provider) => {
          const status = subs[provider.id];
          const connected = status?.connected ?? false;
          const isConnecting = connectingId === provider.id;
          const instructions = instructionsById[provider.id];
          const error = errorById[provider.id];

          return (
            <div key={provider.id}>
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg flex items-center justify-center bg-white dark:bg-dark-input shrink-0">
                  {iconFor(provider.id, "w-5 h-5")}
                </div>
                <div className="flex-1 min-w-0">
                  <span className="text-sm font-medium text-light-text-primary dark:text-white font-family-satoshi">
                    {provider.name}
                  </span>
                  {connected && (
                    <div className="flex items-center gap-1 mt-0.5">
                      <div className="w-1.5 h-1.5 rounded-full bg-green-500" />
                      <span className="text-[10px] text-green-600 dark:text-green-400">Connected</span>
                    </div>
                  )}
                  {isConnecting && (
                    <div className="text-[11px] text-[#808080] dark:text-dark-text-secondary mt-0.5">
                      {instructions || "Waiting for authorization..."}
                    </div>
                  )}
                  {error && (
                    <div className="text-[11px] text-red-500 mt-0.5">{error}</div>
                  )}
                </div>

                <button
                  onClick={() =>
                    isConnecting
                      ? handleCancel(provider.id)
                      : connected
                        ? handleDisconnect(provider.id)
                        : handleConnect(provider.id)
                  }
                  className={`w-28 py-1.5 rounded-lg text-xs font-family-satoshi border transition-colors cursor-pointer shrink-0 ${
                    isConnecting || connected
                      ? "border-red-500 text-red-500 hover:bg-red-500/10"
                      : "border-[#d1d1d1] dark:border-dark-circle-bg text-light-text-primary dark:text-white hover:bg-[#f0f0f0] dark:hover:bg-dark-input"
                  }`}
                >
                  {isConnecting ? "Cancel" : connected ? "Disconnect" : "Connect"}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default memo(SubscriptionsSettings);
