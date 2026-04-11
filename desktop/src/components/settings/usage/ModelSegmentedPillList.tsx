/**
 * Per-model usage list. Each row:
 *   [provider icon / model name]  [ ████▓▓▓▒▒▒░░░  modelTokens/total ]  cost
 *
 * The pill is divided into 4 adjacent segments (Input / Output / Reasoning / Cache),
 * each sized by its share of that model's total tokens. Clicking a row drills
 * into the model's detailed breakdown.
 */

import { memo, useMemo } from "react";
import type { ModelTotalUsage } from "../../../api/coworkApi";
import { MODEL_PROVIDERS } from "../../chat/ModelSelectMenu";
import { useTheme } from "../../../context/ThemeContext";
import {
  CATEGORY_COLORS,
  CATEGORY_LABELS,
  formatCost,
  formatTokens,
  providerShade,
} from "./usageColors";

interface ModelSegmentedPillListProps {
  byModel: Record<string, ModelTotalUsage>;
  grandTotalTokens: number;
  onModelClick: (model: string) => void;
}

interface SegmentDef {
  key: keyof typeof CATEGORY_COLORS;
  value: number;
}

const MIN_VISIBLE_PCT = 8;

const buildSegments = (usage: ModelTotalUsage): SegmentDef[] => [
  { key: "input", value: usage.inputTokens },
  { key: "output", value: usage.outputTokens },
  { key: "reasoning", value: usage.reasoningTokens },
  {
    key: "cache",
    value: (usage.cacheReadTokens || 0) + (usage.cacheWriteTokens || 0),
  },
];

const SegmentedPill = ({
  segments,
  modelTotal,
  maxModelTotal,
  grandTotal,
}: {
  segments: SegmentDef[];
  modelTotal: number;
  maxModelTotal: number;
  grandTotal: number;
}) => {
  const sum = segments.reduce((s, d) => s + d.value, 0);
  // sqrt-scale vs. the biggest model so small-usage models stay visible
  // while the largest still fills the whole bar. Strict ordering preserved.
  const ratio = maxModelTotal > 0 ? Math.min(1, modelTotal / maxModelTotal) : 0;
  const scaled = Math.sqrt(ratio) * 100;
  const displayPct = modelTotal > 0 ? Math.max(scaled, MIN_VISIBLE_PCT) : 0;
  const realPct =
    grandTotal > 0 ? ((modelTotal / grandTotal) * 100).toFixed(1) : "0.0";

  return (
    <div
      className="relative w-full h-7 rounded-full border border-light-sidebar-stroke dark:border-[#3E3939] overflow-hidden bg-transparent"
      title={`${formatTokens(modelTotal)} / ${formatTokens(grandTotal)} (${realPct}%)`}
    >
      <div
        className="absolute inset-y-0 left-0 flex overflow-hidden transition-all duration-300"
        style={{ width: `${displayPct}%` }}
      >
        {segments.map((seg) => {
          const pct = sum > 0 ? (seg.value / sum) * 100 : 0;
          if (pct <= 0) return null;
          return (
            <div
              key={seg.key}
              style={{
                width: `${pct}%`,
                backgroundColor: CATEGORY_COLORS[seg.key],
              }}
              title={`${CATEGORY_LABELS[seg.key]}: ${formatTokens(seg.value)}`}
            />
          );
        })}
      </div>
      <div className="absolute inset-0 flex items-center justify-end pr-3 pointer-events-none">
        <span className="text-[11px] font-semibold text-light-text-primary dark:text-white font-family-satoshi mix-blend-difference">
          {formatTokens(modelTotal)} / {formatTokens(grandTotal)}
        </span>
      </div>
    </div>
  );
};

const ModelSegmentedPillList = ({
  byModel,
  grandTotalTokens,
  onModelClick,
}: ModelSegmentedPillListProps) => {
  const { theme } = useTheme();
  const isDark = theme === "dark";

  const entries = Object.entries(byModel)
    .map(([model, usage]) => ({ model, usage }))
    .sort((a, b) => b.usage.totalTokens - a.usage.totalTokens);

  const maxModelTotal = entries.reduce(
    (m, e) => Math.max(m, e.usage.totalTokens),
    0,
  );

  // Per-model shade: each model's color is a shade of its provider's base
  // hue. Assigned by the model's index within its provider group (sorted
  // biggest-first), so the most-used model of each provider gets the
  // deepest shade — identity + ranking at a glance.
  const modelColorMap = useMemo(() => {
    const perProviderIndex: Record<string, number> = {};
    const map: Record<string, string> = {};
    for (const { model, usage } of entries) {
      const pid = usage.provider || "unknown";
      const idx = perProviderIndex[pid] ?? 0;
      perProviderIndex[pid] = idx + 1;
      map[model] = providerShade(pid, idx);
    }
    return map;
  }, [entries]);

  if (entries.length === 0) {
    return (
      <div className="flex items-center justify-center py-10">
        <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
          No model usage data yet
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {entries.map(({ model, usage }) => {
        const provider = MODEL_PROVIDERS.find((p) => p.id === usage.provider);
        const icon = provider
          ? isDark
            ? provider.darkIcon
            : provider.lightIcon
          : null;
        const segments = buildSegments(usage);
        return (
          <button
            key={model}
            type="button"
            onClick={() => onModelClick(model)}
            className="group flex items-center gap-3 w-full text-left cursor-pointer hover:opacity-90 transition-opacity"
          >
            <span
              className="w-1 h-6 rounded-full shrink-0"
              style={{ backgroundColor: modelColorMap[model] }}
              aria-hidden="true"
            />
            <div className="flex items-center gap-2 w-44 md:w-56 shrink-0 min-w-0">
              {icon && (
                <img src={icon} alt="" className="w-4 h-4 object-contain shrink-0" />
              )}
              <span
                className="text-sm font-medium text-light-text-primary dark:text-white font-family-satoshi truncate"
                title={model}
              >
                {model}
              </span>
            </div>
            <div className="flex-1 min-w-0">
              <SegmentedPill
                segments={segments}
                modelTotal={usage.totalTokens}
                maxModelTotal={maxModelTotal}
                grandTotal={grandTotalTokens}
              />
            </div>
            <span className="w-20 text-right text-sm font-semibold text-light-text-primary dark:text-white font-family-satoshi shrink-0">
              {formatCost(usage.totalCost)}
            </span>
          </button>
        );
      })}
    </div>
  );
};

export default memo(ModelSegmentedPillList);
