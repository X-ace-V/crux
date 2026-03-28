import { useState, useRef, useEffect } from 'react';
import { useChat } from '../context/ChatContext';
/**
 * Top-left model picker — shows the current model name with a dropdown
 * to switch between models of the currently selected provider.
 * Similar to Claude's "Opus 4.6 ▾" selector.
 */
export default function ModelPicker() {
  const { engines, selectedEngine, setEngine } = useChat();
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

  // Find current engine and model
  const currentEngine = engines.find((e) => e.id === selectedEngine?.engineId);
  const currentModel = currentEngine?.models.find((m) => m.id === selectedEngine?.modelId);
  const models = currentEngine?.models || [];
  const canSwitch = models.length > 1;

  if (!currentModel) return null;

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => canSwitch && setOpen(!open)}
        className={`flex items-center gap-1 px-1 py-0.5 rounded-md transition-colors ${
          canSwitch
            ? 'hover:bg-accent-tint dark:hover:bg-dark-circle-bg cursor-pointer'
            : 'cursor-default'
        }`}
      >
        <span className="text-xs font-medium font-satoshi text-light-text-primary dark:text-white truncate max-w-[140px]">
          {currentModel.name}
        </span>
        {canSwitch && (
          <svg
            className={`w-3 h-3 text-light-text-secondary dark:text-dark-text-secondary transition-transform ${open ? 'rotate-180' : ''}`}
            viewBox="0 0 20 20"
            fill="currentColor"
          >
            <path fillRule="evenodd" d="M5.22 8.22a.75.75 0 011.06 0L10 11.94l3.72-3.72a.75.75 0 111.06 1.06l-4.25 4.25a.75.75 0 01-1.06 0L5.22 9.28a.75.75 0 010-1.06z" clipRule="evenodd" />
          </svg>
        )}
      </button>

      {open && canSwitch && (
        <div className="absolute top-full left-0 mt-1 w-56 rounded-xl shadow-lg border border-light-stroke dark:border-dark-stroke bg-light-input dark:bg-dark-input overflow-hidden animate-fade-in z-50">
          {models.map((model) => {
            const isSelected = selectedEngine?.modelId === model.id;
            return (
              <button
                key={model.id}
                onClick={() => {
                  setEngine(currentEngine!.id, model.id);
                  setOpen(false);
                }}
                className={`w-full flex items-center justify-between px-3 py-2.5 text-xs font-satoshi transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-accent-surface dark:bg-accent-dark-surface text-light-text-primary dark:text-white'
                    : 'hover:bg-accent-tint dark:hover:bg-accent-dark-tint text-light-text-primary dark:text-white'
                }`}
              >
                <span className="font-medium">{model.name}</span>
                {isSelected && (
                  <svg className="w-3.5 h-3.5 text-accent" viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z" clipRule="evenodd" />
                  </svg>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
