/** "Connect a provider" command palette — a keyboard-first, searchable list of
 *  the full opencode provider catalog (everything beyond the built-in featured
 *  rows). Pick a provider, enter its API key, save. Mirrors opencode's own picker. */

import { useState, useEffect, useMemo, useCallback, useRef, memo, Fragment } from "react";
import { fetchProviderCatalog, saveProviderKeyApi, type CatalogProvider } from "../../api/workspaceApi";
import { extractErrorMessage, classifyError } from "../../utils/errors";
import ProviderLogo from "../common/ProviderLogo";

// Curated "Popular" bucket floated above the alphabetical list when not
// searching — recognisable providers first, so the common case is one glance,
// not a scroll through 130+ rows. Ids not present in the catalog are skipped.
const POPULAR_ORDER = [
  "mistral", "cohere", "deepseek", "groq", "perplexity", "togetherai",
  "fireworks-ai", "moonshotai", "huggingface", "cerebras", "deepinfra", "baseten",
];

const SectionLabel = ({ text }: { text: string }) => (
  <div className="px-2.5 pt-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-light-text-secondary dark:text-gray-500 font-family-satoshi">
    {text}
  </div>
);

interface ProviderSelectorModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Called after a key is successfully saved so the parent can refresh its list. */
  onConnected: () => void;
}

const ProviderSelectorModal = ({ isOpen, onClose, onConnected }: ProviderSelectorModalProps) => {
  const [providers, setProviders] = useState<CatalogProvider[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [selected, setSelected] = useState<CatalogProvider | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const activeRowRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) { setSearch(""); setSelected(null); setApiKey(""); setError(null); setActiveIndex(0); return; }
    let cancelled = false;
    setLoading(true);
    fetchProviderCatalog()
      .then((list) => { if (!cancelled) setProviders(list); })
      .catch(() => { if (!cancelled) setProviders([]); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [isOpen]);

  // Featured ids have built-in rows, so they're excluded here. When searching,
  // matches are flat (connected first). Otherwise the curated Popular bucket
  // leads, then the rest alphabetically (the catalog arrives name-sorted).
  const { rows, popularCount } = useMemo(() => {
    const base = providers.filter((p) => !p.featured);
    const query = search.trim().toLowerCase();
    if (query) {
      const matched = base
        .filter((p) => p.name.toLowerCase().includes(query) || p.id.toLowerCase().includes(query))
        .sort((a, b) => Number(b.hasKey) - Number(a.hasKey));
      return { rows: matched, popularCount: 0 };
    }
    const byId = new Map(base.map((p) => [p.id, p]));
    const popular = POPULAR_ORDER.map((id) => byId.get(id)).filter((p): p is CatalogProvider => !!p);
    const popularIds = new Set(popular.map((p) => p.id));
    const rest = base.filter((p) => !popularIds.has(p.id));
    return { rows: [...popular, ...rest], popularCount: popular.length };
  }, [providers, search]);

  // Reset the highlight to the top whenever the result set changes.
  useEffect(() => { setActiveIndex(0); }, [search, providers]);

  // Keep the highlighted row in view during keyboard navigation. block:'nearest'
  // is a no-op when the row is already visible, so mouse hover never scrolls.
  useEffect(() => { activeRowRef.current?.scrollIntoView({ block: "nearest" }); }, [activeIndex]);

  const selectProvider = useCallback((provider: CatalogProvider) => {
    setSelected(provider);
    setApiKey("");
    setError(null);
  }, []);

  const clearSelected = useCallback(() => {
    setSelected(null);
    setApiKey("");
    setError(null);
  }, []);

  // Esc steps back from the key prompt overlay to the list, then closes the modal.
  const handleClose = useCallback(() => {
    if (selected) clearSelected();
    else onClose();
  }, [selected, onClose, clearSelected]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") handleClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isOpen, handleClose]);

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActiveIndex((i) => Math.min(i + 1, rows.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActiveIndex((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); const p = rows[activeIndex]; if (p) selectProvider(p); }
  };

  const handleSubmit = async () => {
    if (!selected || !apiKey.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await saveProviderKeyApi(selected.id, apiKey.trim());
      onConnected();
      onClose();
    } catch (err) {
      setError(classifyError(extractErrorMessage(err, "Failed to save key")).message);
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <>
      {/* Provider list — stays mounted; the key prompt overlays on top of it. */}
      <div className="fixed inset-0 z-[60] flex items-center justify-center" onClick={onClose}>
        <div className="absolute inset-0 bg-black/60" />
        <div
          className="glass-surface relative w-full max-w-md mx-4 rounded-2xl bg-light-bg dark:bg-dark-input border border-light-sidebar-stroke dark:border-dark-sidebar-stroke p-5 shadow-2xl max-h-[78vh] flex flex-col"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-black dark:text-white font-family-satoshi">Connect a provider</h2>
            <button
              onClick={onClose}
              aria-label="Close"
              className="text-light-text-secondary dark:text-gray-400 hover:opacity-80 cursor-pointer transition-opacity"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          <input
            autoFocus
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={handleSearchKeyDown}
            placeholder="Search providers"
            className="w-full px-4 py-2 rounded-lg bg-white dark:bg-[#2a2a2a] border border-[#d1d1d1] dark:border-dark-circle-bg text-black dark:text-white text-sm font-family-satoshi outline-none focus:border-accent dark:focus:border-accent-dark mb-3"
          />
          <div className="overflow-y-auto custom-scrollbar flex-1 -mx-1 px-1">
            {loading ? (
              <p className="text-sm text-light-text-secondary dark:text-gray-400 font-family-satoshi py-6 text-center">
                <span className="shimmer-text">Loading providers</span>
              </p>
            ) : rows.length === 0 ? (
              <p className="text-sm text-light-text-secondary dark:text-gray-400 font-family-satoshi py-6 text-center">
                {search.trim() ? `No providers match “${search.trim()}”` : "No providers found"}
              </p>
            ) : (
              <div className="flex flex-col gap-0.5">
                {rows.map((provider, i) => {
                  const isActive = i === activeIndex;
                  return (
                    <Fragment key={provider.id}>
                      {popularCount > 0 && i === 0 && <SectionLabel text="Popular" />}
                      {popularCount > 0 && i === popularCount && <SectionLabel text="All providers" />}
                      <button
                        ref={isActive ? activeRowRef : undefined}
                        onMouseEnter={() => setActiveIndex(i)}
                        onClick={() => selectProvider(provider)}
                        className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer ${isActive ? "bg-[#ececec] dark:bg-white/10" : ""}`}
                      >
                        <ProviderLogo name={provider.name} src={provider.logo ?? undefined} size={28} className="shrink-0" />
                        <span className="flex-1 text-sm text-black dark:text-white font-family-satoshi truncate">{provider.name}</span>
                        {provider.hasKey ? (
                          <span className="flex items-center gap-1 text-[11px] text-green-600 dark:text-green-400 shrink-0">
                            <span className="w-1.5 h-1.5 rounded-full bg-green-500" />
                            Connected
                          </span>
                        ) : (
                          <span className={`text-xs text-light-text-secondary dark:text-gray-500 shrink-0 transition-opacity ${isActive ? "opacity-100" : "opacity-0"}`}>
                            Connect →
                          </span>
                        )}
                      </button>
                    </Fragment>
                  );
                })}
              </div>
            )}
          </div>

          <div className="mt-3 pt-2 border-t border-black/[0.06] dark:border-white/10 text-[10px] text-light-text-secondary dark:text-gray-500 font-family-satoshi">
            ↑↓ navigate · ↵ select · esc close
          </div>
        </div>
      </div>

      {/* API-key prompt — a small card stacked above the dimmed list. */}
      {selected && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center" onClick={clearSelected}>
          <div className="absolute inset-0 bg-black/40" />
          <div
            className="glass-surface relative w-full max-w-sm mx-4 rounded-2xl bg-light-bg dark:bg-dark-input border border-light-sidebar-stroke dark:border-dark-sidebar-stroke p-5 shadow-2xl flex flex-col gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5 min-w-0">
                <ProviderLogo name={selected.name} src={selected.logo ?? undefined} size={36} className="shrink-0" />
                <span className="text-sm font-semibold text-black dark:text-white font-family-satoshi truncate">{selected.name}</span>
              </div>
              <button
                onClick={clearSelected}
                aria-label="Back"
                className="text-light-text-secondary dark:text-gray-400 hover:opacity-80 cursor-pointer transition-opacity shrink-0"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            <input
              autoFocus
              type="password"
              value={apiKey}
              onChange={(e) => { setApiKey(e.target.value); setError(null); }}
              onKeyDown={(e) => { if (e.key === "Enter") handleSubmit(); }}
              placeholder="API key"
              className="w-full px-4 py-2 rounded-lg bg-white dark:bg-[#2a2a2a] border border-[#d1d1d1] dark:border-dark-circle-bg text-black dark:text-white text-sm font-family-satoshi outline-none focus:border-accent dark:focus:border-accent-dark"
            />
            {error && <p className="text-xs text-red-500 font-family-satoshi">{error}</p>}
            <div className="flex justify-end gap-2">
              <button
                onClick={clearSelected}
                className="px-4 py-1.5 rounded-lg border border-[#d1d1d1] dark:border-dark-circle-bg text-light-text-primary dark:text-white text-xs font-family-satoshi hover:bg-[#f0f0f0] dark:hover:bg-dark-input transition-colors cursor-pointer"
              >
                Back
              </button>
              <button
                onClick={handleSubmit}
                disabled={saving || !apiKey.trim()}
                className="px-4 py-1.5 rounded-lg border border-[#d1d1d1] dark:border-dark-circle-bg text-light-text-primary dark:text-white text-xs font-family-satoshi hover:bg-[#f0f0f0] dark:hover:bg-dark-input transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {saving ? <span className="shimmer-text">Saving</span> : "Connect"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default memo(ProviderSelectorModal);
