/**
 * Per-model usage list. Each row:
 *   [provider icon / model name]  [ ████▓▓▓▒▒▒░░░  modelTokens/total ]  cost
 *
 * The pill is divided into 4 adjacent segments (Input / Output / Reasoning / Cache),
 * each sized by its share of that model's total tokens. Clicking a row drills
 * into the model's detailed breakdown.
 */

import { memo } from "react";
import type { ModelTotalUsage } from "../../../api/workspaceApi";
import type { ProviderStatus } from "../../../types/workspace";
import FadeClip from '../../common/FadeClip';
import ProviderLogo from '../../common/ProviderLogo';
import { useTheme } from "../../../context/ThemeContext";
import { resolveProviderMeta } from "./providerMeta";
import {
  CATEGORY_COLORS,
  CATEGORY_LABELS,
  formatCost,
  formatTokens,
} from "./usageColors";

interface ModelSegmentedPillListProps {
  byModel: Record<string, ModelTotalUsage>;
  grandTotalTokens: number;
  /** Live provider list, for resolving each model's provider logo. */
  providers: ProviderStatus[] | undefined;
  onModelClick: (model: string) => void;
}

interface SegmentDef {
  key: keyof typeof CATEGORY_COLORS;
  value: number;
}

const MIN_VISIBLE_PCT = 8;
// Floor width (in % of the filled area) given to every non-zero segment so
// categories with tiny shares — e.g. 0.3% reasoning — still render a visible
// band. Segments with larger actual shares get their floor plus a proportional
// cut of the remaining space, so relative ordering stays obvious.
const SEGMENT_FLOOR_PCT = 6;

const buildSegments = (usage: ModelTotalUsage): SegmentDef[] => [
  { key: "input", value: usage.inputTokens },
  { key: "output", value: usage.outputTokens },
  { key: "reasoning", value: usage.reasoningTokens },
  {
    key: "cache",
    value: (usage.cacheReadTokens || 0) + (usage.cacheWriteTokens || 0),
  },
];

// Allocate segment widths (% of the filled area) so every non-zero segment
// gets at least SEGMENT_FLOOR_PCT while the remaining space is distributed
// proportionally to token counts. Preserves ordering — a 5× bigger category
// still looks ~5× bigger visually.
const allocateSegmentWidths = (segments: SegmentDef[]): Map<string, number> => {
  const widths = new Map<string, number>();
  const visible = segments.filter((s) => s.value > 0);
  if (visible.length === 0) return widths;
  const sum = visible.reduce((s, d) => s + d.value, 0);
  const floorTotal = Math.min(100, visible.length * SEGMENT_FLOOR_PCT);
  const floorEach = floorTotal / visible.length;
  const remaining = 100 - floorTotal;
  for (const seg of visible) {
    widths.set(seg.key, floorEach + (seg.value / sum) * remaining);
  }
  return widths;
};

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
  // sqrt-scale vs. the biggest model so small-usage models stay visible
  // while the largest still fills the whole bar. Strict ordering preserved.
  const ratio = maxModelTotal > 0 ? Math.min(1, modelTotal / maxModelTotal) : 0;
  const scaled = Math.sqrt(ratio) * 100;
  const displayPct = modelTotal > 0 ? Math.max(scaled, MIN_VISIBLE_PCT) : 0;
  const realPct =
    grandTotal > 0 ? ((modelTotal / grandTotal) * 100).toFixed(1) : "0.0";
  const segmentWidths = allocateSegmentWidths(segments);

  return (
    <div
      className="relative w-full h-7 rounded-full border border-light-sidebar-stroke dark:border-dark-sidebar-stroke overflow-hidden bg-transparent"
      title={`${formatTokens(modelTotal)} / ${formatTokens(grandTotal)} (${realPct}%)`}
    >
      <div
        className="absolute inset-y-0 left-0 flex overflow-hidden transition-all duration-300"
        style={{ width: `${displayPct}%` }}
      >
        {segments.map((seg) => {
          const width = segmentWidths.get(seg.key);
          if (!width) return null;
          return (
            <div
              key={seg.key}
              style={{
                width: `${width}%`,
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
  providers,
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
        const meta = resolveProviderMeta(usage.provider, providers, isDark);
        const segments = buildSegments(usage);
        return (
          <button
            key={model}
            type="button"
            onClick={() => onModelClick(model)}
            className="group flex items-center gap-3 w-full text-left cursor-pointer hover:opacity-90 transition-opacity"
          >
            <div className="flex items-center gap-2 w-44 md:w-56 shrink-0 min-w-0">
              <ProviderLogo name={meta.name} src={meta.icon ?? undefined} bare size={18} className="shrink-0" />
              <FadeClip
                className="text-sm font-medium text-light-text-primary dark:text-white font-family-satoshi flex-1 min-w-0"
                title={model}
              >
                {model}
              </FadeClip>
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
