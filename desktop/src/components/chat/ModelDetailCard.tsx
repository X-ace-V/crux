// Shared model-detail hover card. Shows the SELECTED model's catalog details
// (context window, reasoning + effort levels, vision/pdf/tools, knowledge cutoff,
// pricing, description) when the user hovers the provider icon in the input box.
// Used by BOTH the desktop chat (WelcomeInput) and the overlay (OverlayInputBox),
// so the two never drift. All data comes from ProviderStatus.modelDetails, which
// the backend fills straight from the models.dev catalog — nothing hand-maintained.

import { useState, useRef, useCallback, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { ModelDetail, ProviderStatus } from '../../types/workspace';
import { BrainIcon, EyeIcon } from './ModelSelectMenu';

/** Resolve the catalog details for the selected model, mapping the
 *  `opencode-free` display group back to the real `opencode` provider. */
export const findModelDetail = (
  providers: ProviderStatus[] | null | undefined,
  providerId: string | undefined,
  modelName: string | undefined,
): ModelDetail | null => {
  if (!providerId || !modelName) return null;
  const rawId = providerId === 'opencode-free' ? 'opencode' : providerId;
  return providers?.find((p) => p.id === rawId)?.modelDetails?.[modelName] ?? null;
};

const fmtTokens = (n: number | null | undefined): string | null => {
  if (!n || n <= 0) return null;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return `${n}`;
};

const fmtCost = (c?: { input?: number; output?: number }): string | null => {
  if (!c || (c.input == null && c.output == null)) return null;
  const i = c.input != null ? `$${c.input}` : '—';
  const o = c.output != null ? `$${c.output}` : '—';
  return `${i} in · ${o} out / 1M`;
};

export interface ModelDetailCardProps {
  detail: ModelDetail;
  providerName?: string;
  modelId: string;
  isDark: boolean;
}

// Presentational card body. Fields render only when present, so a sparse catalog
// entry never leaves empty rows.
export const ModelDetailCard = ({ detail, providerName, modelId, isDark }: ModelDetailCardProps) => {
  const ctx = fmtTokens(detail.contextLimit);
  const out = fmtTokens(detail.outputLimit);
  const cost = fmtCost(detail.cost);
  const bg = isDark ? 'bg-[#212121] border-white/10 text-white' : 'bg-white border-black/10 text-[#3D3D3A]';
  const sub = isDark ? 'text-white/45' : 'text-black/45';
  const chip = isDark ? 'bg-white/10' : 'bg-black/[0.06]';
  const stats: Array<[string, string]> = [];
  if (ctx) stats.push(['Context', ctx]);
  if (out) stats.push(['Max output', out]);
  if (detail.knowledge) stats.push(['Knowledge', detail.knowledge]);
  if (detail.releaseDate) stats.push(['Released', detail.releaseDate]);

  return (
    <div className={`w-64 rounded-xl border-[0.5px] shadow-lg p-3 font-family-satoshi ${bg}`}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[13px] font-semibold truncate">{detail.name || modelId}</span>
        {providerName && <span className={`text-[10px] shrink-0 ${sub}`}>{providerName}</span>}
      </div>

      {detail.description && (
        <p className={`mt-1 text-[11px] leading-snug ${sub}`}>{detail.description}</p>
      )}

      {(detail.reasoning || detail.vision || detail.pdf || detail.toolCall) && (
        <div className="mt-2 flex flex-wrap gap-1">
          {detail.reasoning && (
            <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] ${chip}`}><BrainIcon /> Reasoning</span>
          )}
          {detail.vision && (
            <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] ${chip}`}><EyeIcon /> Vision</span>
          )}
          {detail.pdf && <span className={`px-1.5 py-0.5 rounded-md text-[10px] ${chip}`}>PDF</span>}
          {detail.toolCall && <span className={`px-1.5 py-0.5 rounded-md text-[10px] ${chip}`}>Tools</span>}
        </div>
      )}

      {detail.effort.length > 0 && (
        <div className="mt-2">
          <div className={`text-[9px] uppercase tracking-wider ${sub}`}>Reasoning effort</div>
          <div className="mt-0.5 text-[11px] capitalize">{detail.effort.join(' · ')}</div>
        </div>
      )}

      {stats.length > 0 && (
        <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5">
          {stats.map(([label, value]) => (
            <div key={label}>
              <div className={`text-[9px] uppercase tracking-wider ${sub}`}>{label}</div>
              <div className="text-[11px]">{value}</div>
            </div>
          ))}
        </div>
      )}

      {cost && <div className={`mt-2 pt-2 border-t-[0.5px] ${isDark ? 'border-white/10' : 'border-black/10'} text-[10px] ${sub}`}>{cost}</div>}
    </div>
  );
};

export interface ModelHoverCardProps {
  detail: ModelDetail | null;
  providerName?: string;
  modelId: string;
  isDark: boolean;
  children: ReactNode;
  /** Preferred open direction. Overlay uses 'up' (its window is short). */
  placement?: 'up' | 'down';
  /** Extra classes for the inline wrapper (e.g. flex alignment of the trigger). */
  className?: string;
  /** Suppress the card entirely (and hide it if open) — e.g. while the model
   *  menu is open, since clicking the icon focuses it and would otherwise pop the card. */
  disabled?: boolean;
}

// Wraps a trigger (the provider icon button) and shows ModelDetailCard on hover
// or keyboard focus. Positioned via a portal in fixed/viewport coords so parent
// overflow (input box, overlay work-area) never clips it; horizontally clamped so
// it can't overflow the window edge — important for the narrow overlay.
export const ModelHoverCard = ({ detail, providerName, modelId, isDark, children, placement = 'up', className, disabled }: ModelHoverCardProps) => {
  const [open, setOpen] = useState(false);
  const [style, setStyle] = useState<React.CSSProperties>({});
  const wrapRef = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const show = useCallback(() => {
    if (disabled) return;
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return;
    const CARD_W = 256;
    const gap = 8;
    const pad = 8;
    let left = rect.left + rect.width / 2 - CARD_W / 2;
    left = Math.max(pad, Math.min(left, window.innerWidth - CARD_W - pad));
    const next: React.CSSProperties = { position: 'fixed', left, width: CARD_W, zIndex: 10000 };
    // Open upward by default; if there isn't room above the icon, drop below.
    if (placement === 'up' && rect.top > 180) next.bottom = window.innerHeight - rect.top + gap;
    else next.top = rect.bottom + gap;
    setStyle(next);
    setOpen(true);
  }, [placement, disabled]);

  const hide = useCallback(() => {
    timer.current = setTimeout(() => setOpen(false), 80);
  }, []);

  return (
    <span
      ref={wrapRef}
      className={`inline-flex${className ? ` ${className}` : ''}`}
      onMouseEnter={detail && !disabled ? show : undefined}
      onMouseLeave={hide}
      onFocus={detail && !disabled ? show : undefined}
      onBlur={hide}
    >
      {children}
      {open && detail && !disabled && createPortal(
        <div style={style} onMouseEnter={show} onMouseLeave={hide}>
          <ModelDetailCard detail={detail} providerName={providerName} modelId={modelId} isDark={isDark} />
        </div>,
        document.body,
      )}
    </span>
  );
};
