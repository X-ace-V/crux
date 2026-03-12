import { useState, useEffect, useCallback, useRef } from "react";
import { useTheme } from "../../context/ThemeContext";
import { useCowork } from "../../context/CoworkContext";
import { fetchProviders, saveProviderKeyApi, deleteProviderKeyApi } from "../../api/coworkApi";
import type { ProviderStatus } from "../../types/cowork";
import useIsMobile from "../../hooks/useIsMobile";

import OpenAIWhite from "../../assets/openai-white.svg";
import OpenAIBlack from "../../assets/openai-black.svg";
import Claude from "../../assets/claude.svg";
import Gemini from "../../assets/gemini.svg";
import Deepseek from "../../assets/deepseek.svg";
import MoonshotWhite from "../../assets/moonshot-white.svg";
import MoonshotBlack from "../../assets/moonshot-black.svg";
import ZaiWhite from "../../assets/zai-white.svg";
import ZaiBlack from "../../assets/zai-black.svg";
import Minimax from "../../assets/minimax.svg";
import GrokWhite from "../../assets/grok-white.svg";
import GrokBlack from "../../assets/grok-black.svg";
import Qwen from "../../assets/qwen.svg";
import WebWhite from "../../assets/web-white.svg";
import WebBlack from "../../assets/web-black.svg";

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
  { id: "deepseek", name: "Deepseek", darkIcon: Deepseek, lightIcon: Deepseek },
  { id: "moonshot", name: "Moonshot AI", darkIcon: MoonshotWhite, lightIcon: MoonshotBlack },
  { id: "zai", name: "Z.AI", darkIcon: ZaiWhite, lightIcon: ZaiBlack },
  { id: "minimax", name: "Minimax", darkIcon: Minimax, lightIcon: Minimax },
  { id: "grok", name: "Grok", darkIcon: GrokWhite, lightIcon: GrokBlack },
  { id: "qwen", name: "Qwen", darkIcon: Qwen, lightIcon: Qwen },
];

const SEARCH_PROVIDERS: ModelProvider[] = [
  { id: "tavily", name: "Tavily", darkIcon: WebWhite, lightIcon: WebBlack },
];

const ALL_PROVIDERS = [...MODEL_PROVIDERS, ...SEARCH_PROVIDERS];

type BorderState = 'success' | 'error' | null;

interface Toast {
  type: 'success' | 'error';
  message: string;
}

const ModelsSettings = () => {
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const isMobile = useIsMobile();

  let coworkContext: ReturnType<typeof useCowork> | null = null;
  try {
    coworkContext = useCowork();
  } catch {
    // CoworkProvider may not be available
  }

  const [providerStatuses, setProviderStatuses] = useState<Record<string, ProviderStatus>>({});
  const [apiKeys, setApiKeys] = useState<Record<string, string>>(
    Object.fromEntries(ALL_PROVIDERS.map((p) => [p.id, ""]))
  );
  const [visibleKeys, setVisibleKeys] = useState<Record<string, boolean>>(
    Object.fromEntries(ALL_PROVIDERS.map((p) => [p.id, false]))
  );
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const [borderStates, setBorderStates] = useState<Record<string, BorderState>>({});
  const [toast, setToast] = useState<Toast | null>(null);
  // Track which providers the user is actively editing (typed into)
  const [editing, setEditing] = useState<Record<string, boolean>>({});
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
    } catch (err) {
      console.error('[ModelsSettings] Failed to load providers:', err);
    }
  }, []);

  useEffect(() => {
    loadProviders();
  }, [loadProviders]);

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      Object.values(borderTimers.current).forEach(clearTimeout);
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, []);

  const showFeedback = (id: string, type: 'success' | 'error', message: string) => {
    // Set border ring color
    setBorderStates((prev) => ({ ...prev, [id]: type }));
    // Auto-clear border after 1.5s
    if (borderTimers.current[id]) clearTimeout(borderTimers.current[id]);
    borderTimers.current[id] = setTimeout(() => {
      setBorderStates((prev) => ({ ...prev, [id]: null }));
    }, 1500);

    // Show toast
    setToast({ type, message });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => {
      setToast(null);
    }, 1500);
  };

  const handleKeyChange = (id: string, value: string) => {
    setApiKeys((prev) => ({ ...prev, [id]: value }));
    setEditing((prev) => ({ ...prev, [id]: true }));
    // Clear border state when user types
    setBorderStates((prev) => ({ ...prev, [id]: null }));
  };

  const toggleVisibility = (id: string) => {
    setVisibleKeys((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleSave = async (id: string) => {
    const key = apiKeys[id];
    if (!key.trim()) return;

    setSaving((prev) => ({ ...prev, [id]: true }));

    try {
      await saveProviderKeyApi(id, key.trim());
      showFeedback(id, 'success', 'Connected');
      setApiKeys((prev) => ({ ...prev, [id]: "" }));
      setVisibleKeys((prev) => ({ ...prev, [id]: false }));
      setEditing((prev) => ({ ...prev, [id]: false }));
      await loadProviders();
      coworkContext?.refreshProviders();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to save key';
      // Show simplified message for invalid keys
      const isInvalidKey = message.toLowerCase().includes('invalid api key') || message.toLowerCase().includes('invalid') ;
      showFeedback(id, 'error', isInvalidKey ? 'Invalid API key' : message);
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
      coworkContext?.refreshProviders();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to delete key';
      showFeedback(id, 'error', message);
    }
  };

  const handleInputFocus = (id: string) => {
    // When user focuses the input on a connected provider, mark as editing
    // so the masked key clears and they can type fresh
    const status = providerStatuses[id];
    if (status?.hasKey && !apiKeys[id]) {
      setEditing((prev) => ({ ...prev, [id]: true }));
    }
  };

  const handleInputBlur = (id: string) => {
    // If the user leaves without typing anything, revert to showing masked key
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
    return 'border-transparent focus:border-[#b9e0a6] dark:focus:border-dark-circle-bg';
  };

  return (
    <div className="relative">
      {/* Toast popup */}
      {toast && (
        <div
          className={`fixed top-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg text-xs font-medium font-family-satoshi shadow-lg transition-all animate-fade-in ${
            toast.type === 'success'
              ? 'bg-green-500 text-white'
              : 'bg-red-500 text-white'
          }`}
        >
          {toast.message}
        </div>
      )}

      {/* Header */}
      <h2 className="text-md font-semibold text-black dark:text-white font-family-satoshi mb-2">
        Models
      </h2>
      <p className="text-sm text-[#808080] dark:text-dark-text-secondary font-family-satoshi mb-8">
        Securely connect any AI model to Crux by adding your API key
      </p>

      {/* Provider Rows */}
      <div className="flex flex-col gap-4">
        {MODEL_PROVIDERS.map((provider) => {
          const icon = isDark ? provider.darkIcon : provider.lightIcon;
          const isVisible = visibleKeys[provider.id];
          const status = providerStatuses[provider.id];
          const hasKey = status?.hasKey ?? false;
          const isSaving = saving[provider.id] ?? false;
          const isEditing = editing[provider.id] ?? false;

          // Show masked placeholder when provider has a key and user isn't actively typing
          const showMasked = hasKey && !isEditing && !apiKeys[provider.id];
          const inputValue = showMasked ? '••••••••••••••••••••' : apiKeys[provider.id];

          return (
            <div key={provider.id}>
              <div className={`${isMobile ? 'flex flex-col gap-2' : 'flex items-center gap-3'}`}>
                {/* Row 1: Icon + Name */}
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg flex items-center justify-center bg-white dark:bg-dark-input shrink-0">
                    <img src={icon} alt={provider.name} className="w-5 h-5" />
                  </div>
                  <div className={isMobile ? '' : 'w-24 shrink-0'}>
                    <span className="text-sm font-medium text-light-text-primary dark:text-white font-family-satoshi">
                      {provider.name}
                    </span>
                    {hasKey && (
                      <div className="flex items-center gap-1 mt-0.5">
                        <div className="w-1.5 h-1.5 rounded-full bg-green-500" />
                        <span className="text-[10px] text-green-600 dark:text-green-400">Connected</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Row 2 (mobile) / inline (desktop): Input */}
                <div className="flex-1 relative">
                  <input
                    type={showMasked || isVisible ? "text" : "password"}
                    value={inputValue}
                    onChange={(e) => handleKeyChange(provider.id, e.target.value)}
                    onFocus={() => handleInputFocus(provider.id)}
                    onBlur={() => handleInputBlur(provider.id)}
                    placeholder={hasKey ? "Enter new key to replace" : "Enter Your API Key"}
                    readOnly={showMasked}
                    className={`w-full px-4 py-1.5 pr-10 rounded-lg bg-white dark:bg-dark-input text-light-text-primary dark:text-white text-sm font-family-satoshi border ${getBorderClass(provider.id)} outline-none transition-colors ${showMasked ? 'cursor-pointer opacity-70' : ''}`}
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

                {/* Row 3 (mobile) / inline (desktop): Buttons */}
                <div className={`flex gap-2 ${isMobile ? '' : 'shrink-0'}`}>
                  <button
                    onClick={() => handleSave(provider.id)}
                    disabled={isSaving || !apiKeys[provider.id].trim()}
                    className={`${isMobile ? 'flex-1' : ''} px-4 py-1.5 rounded-lg border border-[#d1d1d1] dark:border-dark-circle-bg text-light-text-primary dark:text-white text-xs font-family-satoshi hover:bg-[#f0f0f0] dark:hover:bg-dark-input transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed`}
                  >
                    {isSaving ? "Saving..." : "Save"}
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
        })}
      </div>

      {/* Search Section */}
      <h2 className="text-md font-semibold text-black dark:text-white font-family-satoshi mb-2 mt-10">
        Search
      </h2>
      <p className="text-sm text-[#808080] dark:text-dark-text-secondary font-family-satoshi mb-8">
        Add your search API key to enable Deep Research
      </p>

      <div className="flex flex-col gap-4">
        {SEARCH_PROVIDERS.map((provider) => {
          const icon = isDark ? provider.darkIcon : provider.lightIcon;
          const isVisible = visibleKeys[provider.id];
          const status = providerStatuses[provider.id];
          const hasKey = status?.hasKey ?? false;
          const isSaving = saving[provider.id] ?? false;
          const isEditing = editing[provider.id] ?? false;

          const showMasked = hasKey && !isEditing && !apiKeys[provider.id];
          const inputValue = showMasked ? '••••••••••••••••••••' : apiKeys[provider.id];

          return (
            <div key={provider.id}>
              <div className={`${isMobile ? 'flex flex-col gap-2' : 'flex items-center gap-3'}`}>
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg flex items-center justify-center bg-white dark:bg-dark-input shrink-0">
                    <img src={icon} alt={provider.name} className="w-5 h-5" />
                  </div>
                  <div className={isMobile ? '' : 'w-24 shrink-0'}>
                    <span className="text-sm font-medium text-light-text-primary dark:text-white font-family-satoshi">
                      {provider.name}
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
                    placeholder={hasKey ? "Enter new key to replace" : "Enter Your API Key"}
                    readOnly={showMasked}
                    className={`w-full px-4 py-1.5 pr-10 rounded-lg bg-white dark:bg-dark-input text-light-text-primary dark:text-white text-sm font-family-satoshi border ${getBorderClass(provider.id)} outline-none transition-colors ${showMasked ? 'cursor-pointer opacity-70' : ''}`}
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
                    disabled={isSaving || !apiKeys[provider.id].trim()}
                    className={`${isMobile ? 'flex-1' : ''} px-4 py-1.5 rounded-lg border border-[#d1d1d1] dark:border-dark-circle-bg text-light-text-primary dark:text-white text-xs font-family-satoshi hover:bg-[#f0f0f0] dark:hover:bg-dark-input transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed`}
                  >
                    {isSaving ? "Saving..." : "Save"}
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
        })}
      </div>
    </div>
  );
};

export default ModelsSettings;
