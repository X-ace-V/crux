import { memo } from 'react';
/** Horizontal progress bar with optional stacked coloured segments, token count, and cost label. */

export interface Segment {
  value: number;
  color: string;
  /** Minimum % this segment should occupy when balancing (default 5) */
  minPct?: number;
}

import useIsMobile from "../../../hooks/useIsMobile";

interface UsageTokenBarProps {
  label: string;
  value: number;
  total: number;
  color: string;
  cost: number;
  icon?: string;
  /** When provided, renders stacked colored segments instead of a single fill */
  segments?: Segment[];
  /** Minimum bar width % for non-zero values (default 10) */
  minPercent?: number;
}

const formatTokens = (value: number): string => {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return value.toString();
};

const formatCost = (cost: number): string => {
  if (cost >= 1) return `$${cost.toFixed(2)}`;
  if (cost >= 0.01) return `$${cost.toFixed(4)}`;
  return `$${cost.toFixed(6)}`;
};

const DEFAULT_MIN_SEGMENT_PCT = 5;

/** Ensure every non-zero segment gets at least its minPct visibility */
const balanceSegments = (segs: Segment[], total: number): { color: string; pct: number }[] => {
  const active = segs.filter((s) => s.value > 0);
  if (active.length === 0) return [];

  const raw = active.map((s) => ({
    color: s.color,
    pct: total > 0 ? (s.value / total) * 100 : 0,
    minPct: s.minPct ?? DEFAULT_MIN_SEGMENT_PCT,
  }));

  const belowMin = raw.filter((s) => s.pct < s.minPct);
  const aboveMin = raw.filter((s) => s.pct >= s.minPct);

  if (belowMin.length === 0) return raw;

  const reserved = belowMin.reduce((sum, s) => sum + s.minPct, 0);
  const remainingSpace = 100 - reserved;
  const aboveTotal = aboveMin.reduce((sum, s) => sum + s.pct, 0);

  return raw.map((s) => {
    if (s.pct < s.minPct) {
      return { color: s.color, pct: s.minPct };
    }
    return { color: s.color, pct: aboveTotal > 0 ? (s.pct / aboveTotal) * remainingSpace : s.pct };
  });
};

const UsageTokenBar = ({ label, value, total, color, cost, icon, segments, minPercent = 10 }: UsageTokenBarProps) => {
  const isMobile = useIsMobile();
  const percentage = total > 0 ? Math.max((value / total) * 100, value > 0 ? minPercent : 0) : 0;

  if (isMobile) {
    return (
      <div className="flex flex-col gap-1.5">
        {/* Top row: label + cost */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            {icon && <img src={icon} alt={label} className="w-4 h-4 shrink-0" />}
            <span className="text-sm font-bold text-light-text-primary dark:text-white font-family-satoshi">
              {label}
            </span>
          </div>
          <span className="text-xs font-medium text-light-text-primary dark:text-white font-family-satoshi">
            {formatCost(cost)}
          </span>
        </div>

        {/* Bar */}
        <div className="relative h-8 rounded-full border border-[#d0d0d0] dark:border-[#3a3a3a] bg-transparent p-0.75">
          {segments && value > 0 ? (
            <div
              className="absolute top-0.75 bottom-0.75 left-0.75 rounded-full overflow-hidden flex transition-all duration-500 ease-out"
              style={{
                width: `${percentage}%`,
                minWidth: "1.5rem",
                maxWidth: "calc(100% - 6px)",
              }}
            >
              {balanceSegments(segments, value).map((seg, i) => (
                <div
                  key={i}
                  style={{ width: `${seg.pct}%`, backgroundColor: seg.color }}
                  className="h-full shrink-0"
                />
              ))}
            </div>
          ) : (
            <div
              className="absolute top-0.75 bottom-0.75 left-0.75 rounded-full transition-all duration-500 ease-out"
              style={{
                width: `${percentage}%`,
                backgroundColor: color,
                minWidth: value > 0 ? "1.5rem" : "0",
                maxWidth: "calc(100% - 6px)",
              }}
            />
          )}
          <div className="absolute inset-0 flex items-center justify-end pr-3 z-10">
            <span className="text-xs font-medium font-family-satoshi text-black dark:text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.3)]">
              {formatTokens(value)} / {formatTokens(total)}
            </span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-4">
      {/* Icon + Label — outside on the left */}
      <div className="w-28 flex items-center gap-2 shrink-0">
        {icon && <img src={icon} alt={label} className="w-4 h-4 shrink-0" />}
        <span className="text-sm font-bold text-light-text-primary dark:text-white font-family-satoshi truncate">
          {label}
        </span>
      </div>

      {/* Pill container — outlined, numbers inside */}
      <div className="flex-1 relative h-10 rounded-full border border-[#d0d0d0] dark:border-[#3a3a3a] bg-transparent p-0.75">
        {segments && value > 0 ? (
          /* Stacked segments with minimum visibility */
          <div
            className="absolute top-0.75 bottom-0.75 left-0.75 rounded-full overflow-hidden flex transition-all duration-500 ease-out"
            style={{
              width: `${percentage}%`,
              minWidth: "1.5rem",
              maxWidth: "calc(100% - 6px)",
            }}
          >
            {balanceSegments(segments, value).map((seg, i) => (
              <div
                key={i}
                style={{
                  width: `${seg.pct}%`,
                  backgroundColor: seg.color,
                }}
                className="h-full shrink-0"
              />
            ))}
          </div>
        ) : (
          /* Single color fill */
          <div
            className="absolute top-0.75 bottom-0.75 left-0.75 rounded-full transition-all duration-500 ease-out"
            style={{
              width: `${percentage}%`,
              backgroundColor: color,
              minWidth: value > 0 ? "1.5rem" : "0",
              maxWidth: "calc(100% - 6px)",
            }}
          />
        )}

        {/* Numbers — inside the pill, right-aligned */}
        <div className="absolute inset-0 flex items-center justify-end pr-4 z-10">
          <span className="text-sm font-medium font-family-satoshi text-black dark:text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.3)]">
            {formatTokens(value)} / {formatTokens(total)}
          </span>
        </div>
      </div>

      {/* Cost — outside on the right */}
      <span className="w-24 text-sm font-medium text-light-text-primary dark:text-white font-family-satoshi shrink-0 text-right">
        {formatCost(cost)}
      </span>
    </div>
  );
};

export default memo(UsageTokenBar);
