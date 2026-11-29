// ContextMeter — opencode-style context-window usage indicator.
//
// Renders a 10-segment bar (each segment = 10% of the model's context window)
// plus a "NN%" label, with a hover tooltip breaking down used/remaining tokens.
// Data comes from the workspace's `contextUsage` (latest assistant turn). The
// "used" figure is cumulative by nature — opencode re-feeds the full history
// each turn — so it grows as the conversation does. Renders nothing until a
// turn has completed (contextUsage is null).
//
// Two variants:
//  - 'default'  — follows the app theme; tooltip is a solid popover opening UP.
//  - 'overlay'  — forced DARK (the overlay is a dark frosted surface where a
//                 light theme would make the meter invisible); tooltip is
//                 frosted glass opening DOWN (the overlay box clips upward).

import { useState } from 'react';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useTheme } from '../../context/ThemeContext';

interface ContextMeterProps {
  className?: string;
  variant?: 'default' | 'overlay';
  // The overlay response box is draggable; stop mousedown from starting a drag.
  onMouseDown?: (e: React.MouseEvent) => void;
}

const SEGMENT_COUNT = 10;

// <1000 → raw; <10000 → one decimal k; else integer k.
const formatTokens = (n: number): string => {
  if (n < 1000) return String(n);
  if (n < 10000) return `${(n / 1000).toFixed(1)}k`;
  return `${Math.round(n / 1000)}k`;
};

// Session spend is usually cents — show 4 decimals under $1 so a $0.0101 turn
// isn't rounded to $0.01; 2 decimals once it crosses a dollar.
const formatCost = (n: number): string => (n >= 1 ? `$${n.toFixed(2)}` : `$${n.toFixed(4)}`);

export function ContextMeter({ className = '', variant = 'default', onMouseDown }: ContextMeterProps) {
  const { contextUsage, sessionCost } = useWorkspace();
  const { theme } = useTheme();
  const [hovered, setHovered] = useState(false);

  if (!contextUsage || !contextUsage.limit) return null;

  // Overlay forces dark; default follows the app theme.
  const isDark = variant === 'overlay' || theme === 'dark';

  const { used, limit, percent } = contextUsage;
  const barPercent = Math.max(0, Math.min(100, percent));
  const leftPercent = Math.max(0, 100 - percent);

  // Per-segment fill: segment i covers [i*10, (i+1)*10) percent. Fraction filled
  // = clamp((barPercent - i*10) / 10, 0, 1) — handles full / partial / empty
  // segments uniformly (e.g. 73% → 7 full + 30% of the 8th).
  const fillAt = (i: number): number =>
    Math.max(0, Math.min(1, (barPercent - i * SEGMENT_COUNT) / SEGMENT_COUNT));

  const fillClass = isDark ? 'bg-accent-dark' : 'bg-accent';
  const trackClass = isDark ? 'bg-white/15' : 'bg-black/10';
  const labelClass = isDark ? 'text-white/70' : 'text-[#3D3D3A]/70';

  // Tooltip surface + direction differ per variant.
  const tooltipBase =
    'absolute right-0 z-50 whitespace-nowrap rounded-lg px-3 py-2 text-[11px] leading-relaxed shadow-lg pointer-events-none';
  const tooltipDir = variant === 'overlay' ? 'top-full mt-2' : 'bottom-full mb-2';
  const tooltipSurface =
    variant === 'overlay'
      ? 'bg-white/10 backdrop-blur-2xl backdrop-saturate-150 border border-white/15 text-white'
      : isDark
        ? 'bg-[#212121] border border-[#3E3939]/60 text-white'
        : 'bg-white border border-black/10 text-[#3D3D3A]';

  return (
    <div
      className={`relative flex items-center gap-1.5 ${className}`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onMouseDown={onMouseDown}
    >
      <div className="flex items-center gap-0.5">
        {Array.from({ length: SEGMENT_COUNT }, (_, i) => {
          const fill = fillAt(i);
          return (
            <div
              key={i}
              className={`relative h-3 w-[4px] overflow-hidden rounded-[2px] ${trackClass}`}
            >
              <div
                className={`absolute inset-y-0 left-0 ${fillClass}`}
                style={{ width: `${fill * 100}%` }}
              />
            </div>
          );
        })}
      </div>

      <span className={`text-[11px] tabular-nums ${labelClass}`}>{percent}%</span>

      {hovered && (
        <div className={`${tooltipBase} ${tooltipDir} ${tooltipSurface}`}>
          <div className="font-medium opacity-90">Context window:</div>
          <div>
            {percent}% used ({leftPercent}% left)
          </div>
          <div className="opacity-80">
            {formatTokens(used)} / {formatTokens(limit)} tokens used
          </div>
          {sessionCost > 0 && (
            <div className="mt-1 font-medium opacity-90">
              Session cost: <span className="tabular-nums">{formatCost(sessionCost)}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default ContextMeter;
