import { useState, useRef, useEffect } from 'react';
import { useChat } from '../context/ChatContext';
import { useTheme } from '../context/ThemeContext';
import { getProviderIcon, getProviderMeta, getGenericModelIcon } from '../lib/providers';

export default function ModelSelector() {
  const { engines, selectedEngine, setEngine } = useChat();
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // Close on click outside
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  // Current selection info
  const currentIcon = selectedEngine
    ? getProviderIcon(selectedEngine.engineId, isDark)
    : getGenericModelIcon(isDark);

  const currentModelName = selectedEngine
    ? engines
        .flatMap((e) => e.models.map((m) => ({ engineId: e.id, ...m })))
        .find((m) => m.id === selectedEngine.modelId)?.name
    : null;

  const hasEngines = engines.length > 0;

  return (
    <div ref={ref} className="relative">
      {/* Trigger: provider icon (always visible, even with no engines) */}
      <button
        onClick={() => hasEngines && setOpen(!open)}
        className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-accent-tint dark:hover:bg-dark-circle-bg transition-colors cursor-pointer"
        title={currentModelName || 'Select model'}
      >
        <img src={currentIcon} alt="Model" className="w-3.5 h-3.5" />
      </button>

      {/* Dropdown */}
      {open && hasEngines && (
        <div className="absolute bottom-full right-0 mb-2 w-60 rounded-xl shadow-lg border border-light-stroke dark:border-dark-stroke bg-light-input dark:bg-dark-input overflow-hidden animate-fade-in z-50">
          {engines.map((engine) => {
            const meta = getProviderMeta(engine.id);
            const providerIcon = meta
              ? (isDark ? meta.darkIcon : meta.lightIcon)
              : getGenericModelIcon(isDark);

            return (
              <div key={engine.id}>
                {/* Provider header */}
                <div className="flex items-center gap-2 px-3 py-2 border-b border-light-stroke/30 dark:border-dark-stroke/30">
                  <img src={providerIcon} alt={engine.name} className="w-4 h-4" />
                  <span className="text-[11px] font-medium uppercase tracking-wider text-light-text-secondary dark:text-dark-text-secondary">
                    {meta?.name || engine.name}
                  </span>
                </div>

                {/* Models */}
                {engine.models.map((model) => {
                  const isSelected =
                    selectedEngine?.engineId === engine.id &&
                    selectedEngine?.modelId === model.id;

                  return (
                    <button
                      key={model.id}
                      onClick={() => {
                        setEngine(engine.id, model.id);
                        setOpen(false);
                      }}
                      className={`w-full text-left px-4 py-2 text-xs font-geist-mono transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-accent-surface dark:bg-accent-dark-surface text-light-text-primary dark:text-white'
                          : 'hover:bg-accent-tint dark:hover:bg-accent-dark-tint text-light-text-primary dark:text-white'
                      }`}
                    >
                      {model.name}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
