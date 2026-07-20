/** Local model settings — scan for Ollama/LM Studio/llama.cpp servers or connect one by URL. */

import { useState, useEffect, useCallback, memo } from "react";
import { useTheme } from "../../context/ThemeContext";
import { useWorkspace } from "../../context/WorkspaceContext";
import {
  scanLocalModelsApi,
  fetchLocalEndpoints,
  addLocalEndpointApi,
  refreshLocalEndpointApi,
  deleteLocalEndpointApi,
} from "../../api/workspaceApi";
import FadeClip from "../common/FadeClip";
import type { LocalEndpoint } from "../../types/workspace";
import useIsMobile from "../../hooks/useIsMobile";
import { classifyError, extractErrorMessage } from "../../utils/errors";

import OllamaWhite from "../../assets/ollama-white.svg";
import OllamaBlack from "../../assets/ollama-black.svg";

const formatModelName = (id: string): string => id.replace(/:latest$/, '');

interface Feedback {
  type: 'success' | 'error';
  message: string;
}

const LocalModelsSettings = () => {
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

  const [endpoints, setEndpoints] = useState<LocalEndpoint[]>([]);
  const [urlInput, setUrlInput] = useState("");
  const [scanning, setScanning] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [busyEndpointId, setBusyEndpointId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  const loadEndpoints = useCallback(async () => {
    try {
      setEndpoints(await fetchLocalEndpoints());
    } catch (err) {
      console.error('[LocalModelsSettings] Failed to load endpoints:', err);
    }
  }, []);

  // Auto-scan on first open when nothing is connected yet — the user shouldn't
  // need to know ports; a running Ollama/LM Studio just appears.
  const autoScanDone = useState(() => ({ done: false }))[0];
  useEffect(() => {
    (async () => {
      try {
        const saved = await fetchLocalEndpoints();
        setEndpoints(saved);
        if (saved.length === 0 && !autoScanDone.done) {
          autoScanDone.done = true;
          await handleScan();
        }
      } catch (err) {
        console.error('[LocalModelsSettings] Initial load failed:', err);
      }
    })();
  }, []);

  const showFeedback = (type: Feedback['type'], message: string) => {
    setFeedback({ type, message });
    if (type === 'success') setTimeout(() => setFeedback(null), 2500);
  };

  const classifiedError = (err: unknown, fallback: string): string =>
    classifyError(extractErrorMessage(err, fallback)).message;

  /** Saved endpoints affect the model picker — keep WorkspaceContext in sync after every change. */
  const afterChange = async () => {
    await loadEndpoints();
    workspaceContext?.notifyProvidersChanged();
  };

  // Scan auto-connects everything it finds — running model servers should
  // just appear, no manual port entry or Add step.
  const handleScan = async () => {
    setScanning(true);
    try {
      const found = await scanLocalModelsApi();
      if (found.length === 0) {
        showFeedback('error', 'No local model servers found. Is Ollama or LM Studio running?');
      } else {
        const modelCount = found.reduce((sum, endpoint) => sum + endpoint.models.length, 0);
        showFeedback('success', `Connected ${found.length} server(s) with ${modelCount} models`);
      }
      await afterChange();
    } catch (err) {
      showFeedback('error', classifiedError(err, 'Scan failed'));
    } finally {
      setScanning(false);
    }
  };

  const handleAdd = async (url: string) => {
    setConnecting(true);
    try {
      const endpoint = await addLocalEndpointApi(url);
      showFeedback('success', `Connected ${endpoint.name} (${endpoint.models.length} models)`);
      setUrlInput("");
      await afterChange();
    } catch (err) {
      showFeedback('error', classifiedError(err, 'Could not connect to that URL'));
    } finally {
      setConnecting(false);
    }
  };

  const handleRefresh = async (id: string) => {
    setBusyEndpointId(id);
    try {
      const endpoint = await refreshLocalEndpointApi(id);
      showFeedback('success', `${endpoint.name}: ${endpoint.models.length} models`);
      await afterChange();
    } catch (err) {
      showFeedback('error', classifiedError(err, 'Refresh failed'));
    } finally {
      setBusyEndpointId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyEndpointId(id);
    try {
      await deleteLocalEndpointApi(id);
      showFeedback('success', 'Endpoint removed');
      await afterChange();
    } catch (err) {
      showFeedback('error', classifiedError(err, 'Failed to remove endpoint'));
    } finally {
      setBusyEndpointId(null);
    }
  };

  const localIcon = isDark ? OllamaWhite : OllamaBlack;

  const actionButtonClass = "px-4 py-1.5 rounded-lg border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white text-xs font-medium font-family-satoshi hover:bg-[#e0e0e0] dark:hover:bg-[#2a2a2a] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed";

  return (
    <div className="mt-8">
      <h3 className="text-sm font-semibold text-black dark:text-white font-family-satoshi">Local Models</h3>
      <p className="text-xs text-[#808080] dark:text-dark-text-secondary font-family-satoshi mt-0.5 mb-4">
        Run models on your own machine with Ollama, LM Studio, llama.cpp or any OpenAI-compatible server - no API key needed
      </p>

      {feedback && (
        <div
          className={`mb-3 px-3 py-2 rounded-lg text-xs font-family-satoshi ${
            feedback.type === 'success'
              ? 'bg-green-500/10 text-green-600 dark:text-green-400 border border-green-500/30'
              : 'bg-red-500/10 text-red-500 border border-red-500/30'
          }`}
        >
          {feedback.message}
        </div>
      )}

      {/* Scan + manual URL entry */}
      <div className={`${isMobile ? 'flex flex-col gap-2' : 'flex items-center gap-3'} mb-4`}>
        <button onClick={handleScan} disabled={scanning} className={`${actionButtonClass} shrink-0`}>
          {scanning ? <span className="shimmer-text">Scanning</span> : "Scan & connect"}
        </button>
        <div className="flex-1 flex items-center gap-2">
          <input
            type="text"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && urlInput.trim()) handleAdd(urlInput.trim()); }}
            placeholder="http://localhost:11434"
            className="flex-1 px-4 py-1.5 rounded-lg bg-white dark:bg-dark-input text-light-text-primary dark:text-white text-sm font-family-satoshi border border-transparent focus:border-accent dark:focus:border-accent-dark outline-none transition-colors"
          />
          <button
            onClick={() => handleAdd(urlInput.trim())}
            disabled={connecting || !urlInput.trim()}
            className={actionButtonClass}
          >
            {connecting ? <span className="shimmer-text">Connecting</span> : "Connect"}
          </button>
        </div>
      </div>

      {/* Saved endpoints — card chrome mirrors the Crux Cloud card in RemoteSettings:
          icon tile, inline name + status, subtitle, right-aligned pill buttons. */}
      {endpoints.length > 0 && (
        <div className="flex flex-col gap-3">
          {endpoints.map((endpoint) => {
            const isBusy = busyEndpointId === endpoint.id;
            return (
              <div
                key={endpoint.id}
                className="rounded-xl p-4 font-family-satoshi"
                style={{
                  backgroundColor: `color-mix(in srgb, ${isDark ? 'var(--color-accent-dark)' : 'var(--color-accent)'} ${isDark ? '7%' : '5%'}, transparent)`,
                  border: `1px solid color-mix(in srgb, ${isDark ? 'var(--color-accent-dark)' : 'var(--color-accent)'} ${isDark ? '35%' : '30%'}, transparent)`,
                }}
              >
                <div className={`${isMobile ? 'flex flex-col gap-3' : 'flex items-center justify-between'}`}>
                  <div className="flex items-center gap-4 min-w-0">
                    <div
                      className="w-10 h-10 rounded-lg flex items-center justify-center shrink-0"
                      style={{
                        backgroundColor: isDark ? '#1e1e1e' : '#ffffff',
                        boxShadow: !isDark ? '0 1px 4px rgba(0,0,0,0.10)' : undefined,
                      }}
                    >
                      <img src={localIcon} alt="" className="w-6 h-6" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <FadeClip className="text-sm font-medium text-light-text-primary dark:text-white flex-1 min-w-0">
                          {endpoint.name}
                        </FadeClip>
                        <span className="flex items-center gap-1.5 text-xs shrink-0">
                          <span className="w-2 h-2 rounded-full bg-green-500" />
                          <span className="text-green-600 dark:text-green-400">Connected</span>
                        </span>
                      </div>
                      <FadeClip as="p" className="text-xs text-light-text-secondary dark:text-dark-text-secondary mt-0.5">
                        {endpoint.baseUrl} · {endpoint.models.length} {endpoint.models.length === 1 ? 'model' : 'models'}
                      </FadeClip>
                    </div>
                  </div>
                  <div className={`flex items-center gap-2 ${isMobile ? '' : 'shrink-0 ml-3'}`}>
                    <button
                      onClick={() => handleRefresh(endpoint.id)}
                      disabled={isBusy}
                      className={`${isMobile ? 'flex-1' : ''} px-3 py-1.5 rounded-lg text-xs font-medium border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-[#e0e0e0] dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed`}
                    >
                      {isBusy ? <span className="shimmer-text">Refreshing</span> : "Refresh"}
                    </button>
                    <button
                      onClick={() => handleDelete(endpoint.id)}
                      disabled={isBusy}
                      className={`${isMobile ? 'flex-1' : ''} px-3 py-1.5 rounded-lg text-xs font-medium border border-red-500 text-red-500 hover:bg-red-100 dark:hover:bg-red-500/10 cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed`}
                    >
                      Remove
                    </button>
                  </div>
                </div>

                {/* Model names only — capability detail lives in the picker badges. */}
                <div className="mt-3 pt-3 border-t border-light-sidebar-stroke/30 dark:border-dark-sidebar-stroke/30 text-xs text-light-text-primary dark:text-dark-text-secondary">
                  {endpoint.models.map((m) => formatModelName(m.id)).join(', ')}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default memo(LocalModelsSettings);
