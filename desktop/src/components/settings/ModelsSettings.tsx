/** Model provider settings — add, view, and delete API keys for each AI provider. */

import { useState, useEffect, useCallback, useRef, memo, Fragment} from "react";
import { useTheme } from "../../context/ThemeContext";
import { useWorkspace } from "../../context/WorkspaceContext";
import { fetchProviders, saveProviderKeyApi, deleteProviderKeyApi } from "../../api/workspaceApi";
import type { ProviderStatus } from "../../types/workspace";
import useIsMobile from "../../hooks/useIsMobile";
import { classifyError, extractErrorMessage } from "../../utils/errors";
import LocalModelsSettings from "./LocalModelsSettings";
import ProviderSelectorModal from "./ProviderSelectorModal";
import ProviderLogo from "../common/ProviderLogo";
import { getCached, setCached } from "../../lib/settingsCache";

import OpenAIWhite from "../../assets/openai-white.svg";
import OpenAIBlack from "../../assets/openai-black.svg";
import Claude from "../../assets/claude.svg";
import Gemini from "../../assets/gemini.svg";
import GrokWhite from "../../assets/grok-white.svg";
import GrokBlack from "../../assets/grok-black.svg";
import OpenRouterWhite from "../../assets/openrouter-white.svg";
import OpenRouterBlack from "../../assets/openrouter-black.svg";
import OpencodeWhite from "../../assets/opencode-white.svg";
import OpencodeBlack from "../../assets/opencode-black.svg";
import TavilyWhite from "../../assets/tavily-white.svg";
import TavilyBlack from "../../assets/tavily-black.svg";
import Deepgram from "../../assets/deepgram.svg";
import ClosedEyeWhite from "../../assets/closed-eye-white.svg";
import ClosedEye from "../../assets/closed-eye.svg";
import OpenEyeWhite from "../../assets/open-eye-white.svg";
import OpenEye from "../../assets/open-eye.svg";

interface ModelProvider {
  id: string;
  name: string;
  darkIcon: string;
  lightIcon: string;
}

const MODEL_PROVIDERS: ModelProvider[] = [
  { id: "openai", name: "Open AI", darkIcon: OpenAIWhite, lightIcon: OpenAIBlack },
  { id: "anthropic", name: "Anthropic", darkIcon: Claude, lightIcon: Claude },
  { id: "google", name: "Google", darkIcon: Gemini, lightIcon: Gemini },
  { id: "xai", name: "Grok", darkIcon: GrokWhite, lightIcon: GrokBlack },
  { id: "openrouter", name: "OpenRouter", darkIcon: OpenRouterWhite, lightIcon: OpenRouterBlack },
  // One key (from opencode.ai/auth) powers both opencode Zen (pay-as-you-go) and
  // Go (subscription). Free Zen models work with no key at all.
  { id: "opencode", name: "opencode", darkIcon: OpencodeBlack, lightIcon: OpencodeWhite },
];

const TOOL_PROVIDERS: ModelProvider[] = [
  { id: "tavily", name: "Tavily", darkIcon: TavilyWhite, lightIcon: TavilyBlack },
  // Deepgram is an STT engine used by Live Assist — surfaced here so users
  // can paste their key into the same settings page as everything else.
  { id: "deepgram", name: "Deepgram", darkIcon: Deepgram, lightIcon: Deepgram },
];

const ALL_PROVIDERS = [...MODEL_PROVIDERS, ...TOOL_PROVIDERS];

type BorderState = 'success' | 'error' | null;

interface Toast {
  type: 'success' | 'error';
  message: string;
}

const ModelsSettings = () => {
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const isMobile = useIsMobile();

  let workspaceContext: ReturnType<typeof useWorkspace> | null = null;
  try {
    // useWorkspace throws without a provider — tolerate it so this panel renders
    // standalone. Deliberate rules-of-hooks exception (the call is unconditional
    // at runtime; only the surrounding try makes it look conditional).
    // eslint-disable-next-line react-hooks/rules-of-hooks
    workspaceContext = useWorkspace();
  } catch {
    // WorkspaceProvider may not be available
  }

  // Cached: render the saved key state instantly on revisit; the load below only
  // runs when cold, and every mutation re-runs loadProviders (which refreshes it).
  const [providerStatuses, setProviderStatuses] = useState<Record<string, ProviderStatus>>(
    () => getCached<Record<string, ProviderStatus>>("settings:providers") ?? {},
  );
  const [apiKeys, setApiKeys] = useState<Record<string, string>>(
    Object.fromEntries(ALL_PROVIDERS.map((p) => [p.id, ""]))
  );
  const [visibleKeys, setVisibleKeys] = useState<Record<string, boolean>>(
    Object.fromEntries(ALL_PROVIDERS.map((p) => [p.id, false]))
  );
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const [borderStates, setBorderStates] = useState<Record<string, BorderState>>({});
  const [toast, setToast] = useState<Toast | null>(null);
  const [editing, setEditing] = useState<Record<string, boolean>>({});
  const [showCatalog, setShowCatalog] = useState(false);
  const borderTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadProviders = useCallback(async () => {
    try {
      const providers = await fetchProviders();
      const map: Record<string, ProviderStatus> = {};
      for (const p of providers) {
        map[p.id] = p;
      }
      setProviderStatuses(map);
      setCached("settings:providers", map);
    } catch (err) {
      console.error('[ModelsSettings] Failed to load providers:', err);
    }
  }, []);

  // Fetch only when the cache is cold — a warm revisit renders instantly and
  // skips the network; key add/remove handlers call loadProviders() to refresh.
  useEffect(() => {
    if (getCached("settings:providers") === undefined) loadProviders();
  }, [loadProviders]);

  useEffect(() => {
    return () => {
      Object.values(borderTimers.current).forEach(clearTimeout);
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, []);

  /** Flash a coloured border ring on the input and show a toast, both auto-clearing. */
  const showFeedback = (id: string, type: 'success' | 'error', message: string) => {
    setBorderStates((prev) => ({ ...prev, [id]: type }));
    if (borderTimers.current[id]) clearTimeout(borderTimers.current[id]);
    borderTimers.current[id] = setTimeout(() => {
      setBorderStates((prev) => ({ ...prev, [id]: null }));
    }, 1500);

    // Show toast — success auto-dismisses; errors persist until the user closes them.
    setToast({ type, message });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    if (type === 'success') {
      toastTimer.current = setTimeout(() => {
        setToast(null);
      }, 1500);
    }
  };

  const dismissToast = () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(null);
  };

  const handleKeyChange = (id: string, value: string) => {
    setApiKeys((prev) => ({ ...prev, [id]: value }));
    setEditing((prev) => ({ ...prev, [id]: true }));
    setBorderStates((prev) => ({ ...prev, [id]: null }));
  };

  const toggleVisibility = (id: string) => {
    setVisibleKeys((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const classifiedError = (err: unknown, fallback: string): string =>
    classifyError(extractErrorMessage(err, fallback)).message;

  const handleSave = async (id: string) => {
    const key = apiKeys[id] ?? '';
    if (!key.trim()) return;

    setSaving((prev) => ({ ...prev, [id]: true }));

    try {
      await saveProviderKeyApi(id, key.trim());
      showFeedback(id, 'success', 'Connected');
      setApiKeys((prev) => ({ ...prev, [id]: "" }));
      setVisibleKeys((prev) => ({ ...prev, [id]: false }));
      setEditing((prev) => ({ ...prev, [id]: false }));
      await loadProviders();
      workspaceContext?.refreshProviders();
    } catch (err: unknown) {
      showFeedback(id, 'error', classifiedError(err, 'Failed to save key'));
    } finally {
      setSaving((prev) => ({ ...prev, [id]: false }));
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteProviderKeyApi(id);
      setApiKeys((prev) => ({ ...prev, [id]: "" }));
      setVisibleKeys((prev) => ({ ...prev, [id]: false }));
      setEditing((prev) => ({ ...prev, [id]: false }));
      showFeedback(id, 'success', 'Key deleted');
      await loadProviders();
      workspaceContext?.refreshProviders();
    } catch (err: unknown) {
      showFeedback(id, 'error', classifiedError(err, 'Failed to delete key'));
    }
  };

  const handleInputFocus = (id: string) => {
    // Clear the masked placeholder so the user can type a fresh key
    const status = providerStatuses[id];
    if (status?.hasKey && !apiKeys[id]) {
      setEditing((prev) => ({ ...prev, [id]: true }));
    }
  };

  const handleInputBlur = (id: string) => {
    if (!apiKeys[id]) {
      setEditing((prev) => ({ ...prev, [id]: false }));
    }
  };

  const eyeClosedIcon = isDark ? ClosedEyeWhite : ClosedEye;
  const eyeOpenIcon = isDark ? OpenEyeWhite : OpenEye;

  const getBorderClass = (id: string): string => {
    const state = borderStates[id];
    if (state === 'success') return 'border-green-500';
    if (state === 'error') return 'border-red-500';
    return 'border-transparent focus:border-accent dark:focus:border-accent-dark';
  };

  // Featured rows + any long-tail providers connected via the catalog picker
  // (present in providerStatuses but not built-in). Long-tail rows have no bundled
  // icon, so ProviderLogo renders an identicon. They sit between the models and
  // tools sections so the Tools/Local header still precedes the first tool row.
  type DisplayProvider = { id: string; name: string; darkIcon?: string; lightIcon?: string; logo?: string | null };
  const knownIds = new Set(ALL_PROVIDERS.map((p) => p.id));
  const extraProviders: DisplayProvider[] = Object.values(providerStatuses)
    .filter((s) => s.hasKey && !s.isLocal && !knownIds.has(s.id) && s.id !== 'opencode-go')
    .map((s) => ({ id: s.id, name: s.name || s.id, logo: s.logo ?? null }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const displayProviders: DisplayProvider[] = [...MODEL_PROVIDERS, ...extraProviders, ...TOOL_PROVIDERS];

  return (
    <div className="relative">
      {toast && (
        <div className="fixed top-0 left-0 right-0 z-50 pointer-events-none flex flex-col items-center pt-14 px-4 animate-fade-in">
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

      <div className="flex items-start justify-between gap-3 mb-8">
        <div>
          <h2 className="text-md font-semibold text-black dark:text-white font-family-satoshi mb-2">
            Models
          </h2>
          <p className="text-sm text-[#808080] dark:text-dark-text-secondary font-family-satoshi">
            Securely connect any AI model to Crux by adding your API key
          </p>
        </div>
        <button
          onClick={() => setShowCatalog(true)}
          className="shrink-0 px-4 py-1.5 rounded-lg border border-[#d1d1d1] dark:border-dark-circle-bg text-light-text-primary dark:text-white text-xs font-family-satoshi hover:bg-[#f0f0f0] dark:hover:bg-dark-input transition-colors cursor-pointer"
        >
          View more
        </button>
      </div>

      <div className="flex flex-col gap-4">
        {displayProviders.map((provider) => {
          const isFirstTool = TOOL_PROVIDERS[0]?.id === provider.id;
          const toolSection = isFirstTool ? (
            <div key="local-and-tools-header">
              <LocalModelsSettings />
              <div className="mt-8 mb-1">
              <h3 className="text-sm font-semibold text-black dark:text-white font-family-satoshi">Tools</h3>
                <p className="text-xs text-[#808080] dark:text-dark-text-secondary font-family-satoshi mt-0.5">
                  Connect external services to enable additional capabilities
                </p>
              </div>
            </div>
          ) : null;
          // Featured providers ship a bundled dark/light icon pair (theme-adaptive);
          // long-tail providers fall back to the single-colour models.dev logo.
          const hasBundledIcon = !!(provider.darkIcon || provider.lightIcon);
          const icon = (isDark ? provider.darkIcon : provider.lightIcon) ?? provider.logo ?? undefined;
          const isVisible = visibleKeys[provider.id];
          const status = providerStatuses[provider.id];
          const hasKey = status?.hasKey ?? false;
          // A connected subscription owns this provider's credential — the key
          // field is locked until the user disconnects the sub (see Subscriptions).
          const subConnected = status?.hasSubscription ?? false;
          const isSaving = saving[provider.id] ?? false;
          const isEditing = editing[provider.id] ?? false;

          const showMasked = hasKey && !isEditing && !apiKeys[provider.id];
          const inputValue = subConnected
            ? ''
            : (showMasked ? '••••••••••••••••••••' : (apiKeys[provider.id] ?? ''));

          const card = (
            <div key={provider.id}>
              <div className={`${isMobile ? 'flex flex-col gap-2' : 'flex items-center gap-3'}`}>
                <div className="flex items-center gap-3">
                  <ProviderLogo name={provider.name} src={icon} adaptiveLogo={hasBundledIcon} size={40} className="shrink-0" />
                  <div className={isMobile ? '' : 'w-24 shrink-0'}>
                    <span className="text-sm font-medium text-light-text-primary dark:text-white font-family-satoshi whitespace-nowrap">
                      {provider.name}
                      {provider.id === 'opencode' && (
                        <span className="ml-1 text-[9px] font-normal text-light-text-secondary dark:text-gray-400 align-middle">Zen/Go</span>
                      )}
                    </span>
                    {hasKey && (
                      <div className="flex items-center gap-1 mt-0.5">
                        <div className="w-1.5 h-1.5 rounded-full bg-green-500" />
                        <span className="text-[10px] text-green-600 dark:text-green-400">Connected</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex-1 relative">
                  <input
                    type={showMasked || isVisible ? "text" : "password"}
                    value={inputValue}
                    onChange={(e) => handleKeyChange(provider.id, e.target.value)}
                    onFocus={() => handleInputFocus(provider.id)}
                    onBlur={() => handleInputBlur(provider.id)}
                    placeholder={
                      subConnected
                        ? "Connected via subscription. Disconnect it to use a key"
                        : hasKey ? "Enter new key to replace" : "Enter Your API Key"
                    }
                    readOnly={showMasked}
                    disabled={subConnected}
                    className={`w-full px-4 py-1.5 pr-10 rounded-lg bg-white dark:bg-dark-input text-light-text-primary dark:text-white text-sm font-family-satoshi border ${getBorderClass(provider.id)} outline-none transition-colors ${showMasked ? 'cursor-pointer opacity-70' : ''} ${subConnected ? 'opacity-50 cursor-not-allowed' : ''}`}
                  />
                  {apiKeys[provider.id] && !showMasked && (
                    <button
                      onClick={() => toggleVisibility(provider.id)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer"
                    >
                      <img
                        src={isVisible ? eyeOpenIcon : eyeClosedIcon}
                        alt={isVisible ? "Hide" : "Show"}
                        className="w-4 h-4 opacity-60 hover:opacity-100 transition-opacity"
                      />
                    </button>
                  )}
                </div>

                <div className={`flex gap-2 ${isMobile ? '' : 'shrink-0'}`}>
                  <button
                    onClick={() => handleSave(provider.id)}
                    disabled={isSaving || subConnected || !(apiKeys[provider.id] ?? '').trim()}
                    className={`${isMobile ? 'flex-1' : ''} px-4 py-1.5 rounded-lg border border-[#d1d1d1] dark:border-dark-circle-bg text-light-text-primary dark:text-white text-xs font-family-satoshi hover:bg-[#f0f0f0] dark:hover:bg-dark-input transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed`}
                  >
                    {isSaving ? <span className="shimmer-text">Saving</span> : "Save"}
                  </button>
                  <button
                    onClick={() => handleDelete(provider.id)}
                    disabled={!hasKey}
                    className={`${isMobile ? 'flex-1' : ''} px-4 py-1.5 rounded-lg border border-red-500 text-red-500 text-xs font-family-satoshi hover:bg-red-500/10 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed`}
                  >
                    Delete
                  </button>
                </div>
              </div>
            </div>
          );

          return toolSection ? <Fragment key={provider.id}>{toolSection}{card}</Fragment> : card;
        })}
      </div>

      <ProviderSelectorModal
        isOpen={showCatalog}
        onClose={() => setShowCatalog(false)}
        onConnected={() => {
          showFeedback('catalog', 'success', 'Connected');
          loadProviders();
          workspaceContext?.refreshProviders();
        }}
      />
    </div>
  );
};

export default memo(ModelsSettings);
