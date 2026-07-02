// Slash-command menu — opens above the chat input when the user types "/".
// Presentational only: the parent (WelcomeInput) owns the open state, the row
// list (root vs Model/MCP/Skills sub-views), keyboard navigation (active id),
// and the row actions.
//
// Rows are either non-selectable section headers (provider names in the Model
// view) or selectable items. Each row can carry a leading `icon` (the slot is
// reserved even when absent so labels stay aligned). Items can carry a
// right-aligned `hint` (e.g. the current model on the root Model row) and a
// `checked` flag (active MCP / current model). Styling mirrors WorkspacePlusMenu:
// inset rounded-lg pills so the hover/active highlight is a rounded chip, not a
// flat edge-to-edge bar.

import type { ReactNode } from 'react';
import { useEffect, useRef } from 'react';
import { useTheme } from '../../context/ThemeContext';

export interface SlashHeaderRow {
  kind: 'header';
  id: string;
  label: string;
  icon?: ReactNode;
}

export interface SlashItemRow {
  kind: 'item';
  id: string;
  label: string;
  icon?: ReactNode;
  // Right-aligned muted text (action hint, current value, "custom"/"built-in").
  hint?: string;
  // Lowercased terms matched against the typed query (besides the label).
  keywords?: string[];
  // Renders a checkmark on the right (active MCP toggle).
  checked?: boolean;
  // Persistent background highlight marking the current selection (current model).
  selected?: boolean;
  // Shown dimmed and non-selectable (e.g. Compact on an empty session).
  disabled?: boolean;
  run: () => void;
}

export type SlashRow = SlashHeaderRow | SlashItemRow;

interface SlashCommandMenuProps {
  rows: SlashRow[];
  activeId: string | null;
  onHover: (id: string) => void;
  onSelect: (row: SlashItemRow) => void;
  variant?: 'default' | 'overlay';
}

export function SlashCommandMenu({
  rows,
  activeId,
  onHover,
  onSelect,
  variant = 'default',
}: SlashCommandMenuProps) {
  const { theme } = useTheme();
  const isDark = variant === 'overlay' || theme === 'dark';
  const listRef = useRef<HTMLDivElement>(null);

  // Keep the active row in view as the user arrows through.
  useEffect(() => {
    if (!activeId) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-slash-id="${CSS.escape(activeId)}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeId]);

  if (rows.length === 0) return null;

  // Match the model/plus menus: solid surface, accent-tint hover/active.
  const surface =
    variant === 'overlay'
      ? 'bg-white/10 backdrop-blur-2xl backdrop-saturate-150 border border-white/15'
      : isDark
        ? 'bg-[#212121] border border-[#3E3939]/60'
        : 'bg-white border border-black/10';
  const tint = isDark ? 'bg-accent-dark-tint' : 'bg-accent-tint';
  const hoverTint = isDark ? 'hover:bg-accent-dark-tint' : 'hover:bg-accent-tint';
  const labelColor = isDark ? 'text-white' : 'text-[#3D3D3A]';
  const hintColor = isDark ? 'text-white/40' : 'text-[#3D3D3A]/50';

  return (
    <div
      className={`absolute bottom-full left-0 mb-2 w-full max-w-md z-30 overflow-hidden rounded-2xl shadow-lg ${surface}`}
    >
      {/* p-1.5 insets the rows so each rounded-lg highlight reads as a chip.
          Fixed max height (~root menu's opening size): sub-views scroll inside
          rather than expanding and overflowing the top of the page. */}
      <div ref={listRef} className="max-h-52 overflow-y-auto custom-scrollbar p-1.5">
        {rows.map((row) => {
          if (row.kind === 'header') {
            return (
              <div
                key={row.id}
                className={`flex items-center gap-2.5 px-2 pt-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wide font-family-satoshi ${hintColor}`}
              >
                <span className="w-4 h-4 flex items-center justify-center shrink-0">{row.icon}</span>
                {row.label}
              </div>
            );
          }

          const active = row.id === activeId;
          const disabled = !!row.disabled;
          return (
            <button
              key={row.id}
              type="button"
              data-slash-id={row.id}
              disabled={disabled}
              // mousedown (not click) so the textarea doesn't blur/clear first.
              onMouseDown={(e) => {
                e.preventDefault();
                if (!disabled) onSelect(row);
              }}
              onMouseEnter={() => !disabled && onHover(row.id)}
              className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${disabled ? 'opacity-40 cursor-not-allowed' : `cursor-pointer ${hoverTint}`} ${(active || row.selected) && !disabled ? tint : ''}`}
            >
              {/* min-w (not fixed w) so a wide leading element — e.g. the
                  Context view's 10-segment gauge — can expand the slot; normal
                  16px icons are unaffected (centered within the 1rem minimum). */}
              <span className="min-w-[1rem] h-4 flex items-center justify-center shrink-0">{row.icon}</span>
              <span className={`font-medium font-family-satoshi ${labelColor}`}>{row.label}</span>
              <span className="ml-auto flex items-center gap-2 pl-2">
                {row.hint && (
                  <span className={`font-family-satoshi ${hintColor}`}>{row.hint}</span>
                )}
                {row.checked && (
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" className={`shrink-0 ${labelColor}`}>
                    <path d="M5 13l4 4L19 7" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default SlashCommandMenu;
