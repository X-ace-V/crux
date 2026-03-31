import { useState, useRef, useEffect, useMemo } from 'react';
import { useChat } from '../context/ChatContext';

/** Group prefix display names for OpenRouter sub-providers */
const GROUP_LABELS: Record<string, string> = {
  openai: 'OpenAI', google: 'Google', anthropic: 'Anthropic',
  'x-ai': 'Grok', deepseek: 'DeepSeek', 'z-ai': 'ZhipuAI',
  moonshotai: 'Moonshot', qwen: 'Qwen', minimax: 'MiniMax',
  'meta-llama': 'Meta Llama', mistralai: 'Mistral',
  'bytedance-seed': 'ByteDance',
};

const getModelGroup = (modelId: string): string | null =>
  modelId.includes('/') ? modelId.split('/')[0] : null;

const displayModelName = (modelId: string): string => {
  let name = modelId;
  if (name.includes('/')) name = name.split('/').pop()!;
  if (name.endsWith(':free')) name = name.slice(0, -5);
  return name;
};

/**
 * Top-left model picker — shows the current model name with a dropdown
 * to switch between models of the currently selected provider.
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

  const currentEngine = engines.find((e) => e.id === selectedEngine?.engineId);
  const currentModel = currentEngine?.models.find((m) => m.id === selectedEngine?.modelId);
  const models = currentEngine?.models || [];
  const canSwitch = models.length > 1;

  // Check if this engine has grouped models (e.g. OpenRouter with provider/ prefixes)
  const hasGroups = useMemo(
    () => models.some((m) => m.id.includes('/')),
    [models],
  );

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
        <span className="text-xs font-medium font-satoshi text-light-text-primary dark:text-white truncate max-w-35">
          {displayModelName(currentModel.id)}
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
        <div className="absolute top-full left-0 mt-1 w-52 rounded-xl shadow-lg border border-light-stroke dark:border-dark-stroke bg-light-input dark:bg-dark-input animate-fade-in z-50 py-1.5 px-1.5 max-h-80 overflow-y-auto">
          {(() => {
            let lastGroup: string | null = null;
            return models.map((model) => {
              const isSelected = selectedEngine?.modelId === model.id;
              const group = hasGroups ? getModelGroup(model.id) : null;
              const showGroupHeader = group && group !== lastGroup;
              if (group) lastGroup = group;

              return (
                <div key={model.id}>
                  {showGroupHeader && (
                    <div className="px-2 pt-2 pb-0.5 text-[9px] font-semibold uppercase tracking-wider text-light-text-secondary dark:text-dark-text-secondary font-satoshi">
                      {GROUP_LABELS[group!] || group}
                    </div>
                  )}
                  <button
                    onClick={() => {
                      setEngine(currentEngine!.id, model.id);
                      setOpen(false);
                    }}
                    className={`w-full flex items-center px-2 py-1.5 rounded-lg text-xs font-satoshi transition-colors cursor-pointer text-light-text-primary dark:text-white ${
                      isSelected
                        ? 'bg-accent-surface dark:bg-accent-dark-surface'
                        : 'hover:bg-accent-tint dark:hover:bg-accent-dark-tint'
                    }`}
                  >
                    <span className="font-medium">{displayModelName(model.id)}</span>
                  </button>
                </div>
              );
            });
          })()}
        </div>
      )}
    </div>
  );
}
