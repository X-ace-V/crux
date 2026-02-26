interface Segment {
  value: number;
  color: string;
}

interface UsageTokenBarProps {
  label: string;
  value: number;
  total: number;
  color: string;
  cost: number;
  icon?: string;
  /** When provided, renders stacked colored segments instead of a single fill */
  segments?: Segment[];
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

const UsageTokenBar = ({ label, value, total, color, cost, icon, segments }: UsageTokenBarProps) => {
  const percentage = total > 0 ? Math.max((value / total) * 100, 2) : 0;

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
          /* Stacked segments */
          <div
            className="absolute top-0.75 bottom-0.75 left-0.75 rounded-full overflow-hidden flex transition-all duration-500 ease-out"
            style={{
              width: `${percentage}%`,
              minWidth: "1.5rem",
              maxWidth: "calc(100% - 6px)",
            }}
          >
            {segments.map((seg, i) => {
              const segPct = value > 0 ? (seg.value / value) * 100 : 0;
              if (segPct <= 0) return null;
              return (
                <div
                  key={i}
                  style={{
                    width: `${segPct}%`,
                    backgroundColor: seg.color,
                  }}
                  className="h-full shrink-0"
                />
              );
            })}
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

export default UsageTokenBar;
