// Slash-command menu — opens above the chat input when the user types "/".
// Presentational only: the parent (WelcomeInput) owns the open state, the
// filtered list, keyboard navigation (active index), and command actions.

import { useEffect, useRef } from 'react';
import { useTheme } from '../../context/ThemeContext';

export interface SlashCommand {
  id: string;
  label: string;
  hint?: string;
  // Lowercased terms matched against the typed query (besides the label).
  keywords?: string[];
  // Shown dimmed and non-selectable (e.g. Compact on an empty session).
  disabled?: boolean;
  run: () => void;
}

interface SlashCommandMenuProps {
  commands: SlashCommand[];
  activeIndex: number;
  onHover: (index: number) => void;
  onSelect: (command: SlashCommand) => void;
  variant?: 'default' | 'overlay';
}

export function SlashCommandMenu({
  commands,
  activeIndex,
  onHover,
  onSelect,
  variant = 'default',
}: SlashCommandMenuProps) {
  const { theme } = useTheme();
  const isDark = variant === 'overlay' || theme === 'dark';
  const listRef = useRef<HTMLDivElement>(null);

  // Keep the active row in view as the user arrows through.
  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-slash-index="${activeIndex}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  if (commands.length === 0) return null;

  const surface =
    variant === 'overlay'
      ? 'bg-white/10 backdrop-blur-2xl backdrop-saturate-150 border border-white/15'
      : isDark
        ? 'bg-[#212121] border border-[#3E3939]/60'
        : 'bg-white border border-black/10';

  return (
    <div
      className={`absolute bottom-full left-0 mb-2 w-full max-w-md z-30 overflow-hidden rounded-2xl shadow-lg ${surface}`}
    >
      <div ref={listRef} className="max-h-64 overflow-y-auto custom-scrollbar py-1.5">
        {commands.map((command, index) => {
          const active = index === activeIndex;
          const activeBg = isDark ? 'bg-white/10' : 'bg-black/5';
          const disabled = !!command.disabled;
          return (
            <button
              key={command.id}
              type="button"
              data-slash-index={index}
              disabled={disabled}
              // Use mousedown so the textarea doesn't blur/clear before the click.
              onMouseDown={(e) => {
                e.preventDefault();
                if (!disabled) onSelect(command);
              }}
              onMouseEnter={() => onHover(index)}
              className={`flex w-full items-center gap-3 px-4 py-2 text-left transition-colors ${disabled ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'} ${active && !disabled ? activeBg : ''}`}
            >
              <span
                className={`text-sm font-medium font-family-satoshi ${isDark ? 'text-white' : 'text-[#3D3D3A]'}`}
              >
                {command.label}
              </span>
              {command.hint && (
                <span
                  className={`ml-auto text-xs font-family-satoshi ${isDark ? 'text-white/40' : 'text-[#3D3D3A]/50'}`}
                >
                  {command.hint}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default SlashCommandMenu;
