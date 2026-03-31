import { useState, useRef, useEffect } from 'react';
import { useChat } from '../context/ChatContext';
import { useTheme } from '../context/ThemeContext';
import { getProviderIcon, getProviderMeta, getGenericModelIcon } from '../lib/providers';

/**
 * Provider-only selector for the input bar.
 * Shows the current provider icon; click opens a menu ABOVE the input
 * listing only available providers (engines with API keys configured).
 * If only one provider is available, click does nothing.
 */
export default function ModelSelector() {
  const { engines, selectedEngine, setEngine } = useChat();
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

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

  const currentIcon = selectedEngine
    ? getProviderIcon(selectedEngine.engineId, isDark)
    : getGenericModelIcon(isDark);

  const canSwitch = engines.length > 1;

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => canSwitch && setOpen(!open)}
        className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors ${
          canSwitch ? 'hover:bg-accent-tint dark:hover:bg-dark-circle-bg cursor-pointer' : 'cursor-default'
        }`}
        title={canSwitch ? 'Switch provider' : undefined}
      >
        <img src={currentIcon} alt="Provider" className="w-3.5 h-3.5" />
      </button>

      {open && canSwitch && (
        <div className="absolute bottom-full right-0 mb-2 w-44 rounded-xl shadow-lg border border-light-stroke dark:border-dark-stroke bg-light-input dark:bg-dark-input animate-fade-in z-50 py-1.5 px-1.5">
          {engines.map((engine) => {
            const meta = getProviderMeta(engine.id);
            const icon = meta
              ? (isDark ? meta.darkIcon : meta.lightIcon)
              : getGenericModelIcon(isDark);
            const isSelected = selectedEngine?.engineId === engine.id;

            return (
              <button
                key={engine.id}
                onClick={() => {
                  const firstModel = engine.models[0];
                  if (firstModel) setEngine(engine.id, firstModel.id);
                  setOpen(false);
                }}
                className={`w-full flex items-center gap-2.5 px-2 py-1.5 rounded-lg text-xs font-satoshi transition-colors cursor-pointer text-light-text-primary dark:text-white ${
                  isSelected
                    ? 'bg-accent-surface dark:bg-accent-dark-surface'
                    : 'hover:bg-accent-tint dark:hover:bg-accent-dark-tint'
                }`}
              >
                <img src={icon} alt={engine.name} className="w-4 h-4" />
                <span className="font-medium">{meta?.name || engine.name}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
