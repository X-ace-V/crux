/**
 * Per-Model Usage tab. Pie on top (slices per model) with a segmented pill
 * list beneath. Clicking either drills into a per-model detail view showing
 * that model's category pill breakdown, with a Back button.
 */

import { memo, useEffect, useMemo, useState } from "react";
import UsagePieChart, { type ModelSlice } from "./UsagePieChart";
import ModelSegmentedPillList from "./ModelSegmentedPillList";
import CategoryPillBars from "./CategoryPillBars";
import { fetchTotalUsage, type TotalUsageData, EMPTY_INPUT_BREAKDOWN } from "../../../api/coworkApi";
import { MODEL_PROVIDERS } from "../../chat/ModelSelectMenu";
import { useTheme } from "../../../context/ThemeContext";
import { formatCost } from "./usageColors";

const MODEL_PALETTE = [
  "#F87171",
  "#A78BFA",
  "#22D3EE",
  "#FBBF24",
  "#34D399",
  "#60A5FA",
  "#F472B6",
  "#FB923C",
];

const UsagePerModel = () => {
  const { theme } = useTheme();
  const isDark = theme === "dark";

  const [usage, setUsage] = useState<TotalUsageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedModel, setSelectedModel] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      try {
        setLoading(true);
        const data = await fetchTotalUsage();
        setUsage(data);
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setLoading(false);
      }
    };
    load();
  }, []);

  const modelSlices = useMemo<ModelSlice[]>(() => {
    if (!usage) return [];
    return Object.entries(usage.byModel)
      .map(([model, u], idx) => ({
        model,
        provider: u.provider,
        tokens: u.totalTokens,
        color: MODEL_PALETTE[idx % MODEL_PALETTE.length],
      }))
      .sort((a, b) => b.tokens - a.tokens);
  }, [usage]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="w-6 h-6 border-2 border-[#4ADE80] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-center justify-center py-20">
        <p className="text-sm text-red-400">Failed to load usage data</p>
      </div>
    );
  }

  if (!usage || Object.keys(usage.byModel).length === 0) {
    return (
      <div className="flex items-center justify-center py-20">
        <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
          No model usage data yet
        </p>
      </div>
    );
  }

  const grandTotalTokens = Object.values(usage.byModel).reduce(
    (s, m) => s + m.totalTokens,
    0,
  );

  // ── Drill-down view: scoped to a single model ─────────────────────────
  if (selectedModel && usage.byModel[selectedModel]) {
    const m = usage.byModel[selectedModel];
    const provider = MODEL_PROVIDERS.find((p) => p.id === m.provider);
    const icon = provider ? (isDark ? provider.darkIcon : provider.lightIcon) : null;
    const cacheTokens = (m.cacheReadTokens || 0) + (m.cacheWriteTokens || 0);

    return (
      <div className="flex flex-col gap-6">
        <button
          type="button"
          onClick={() => setSelectedModel(null)}
          className="self-start flex items-center gap-1 text-sm font-medium text-light-text-secondary dark:text-dark-text-secondary hover:text-light-text-primary dark:hover:text-white font-family-satoshi cursor-pointer transition-colors"
        >
          ← Back to all models
        </button>

        <div className="flex items-center gap-3">
          {icon && <img src={icon} alt="" className="w-5 h-5 object-contain" />}
          <span className="text-base font-semibold text-light-text-primary dark:text-white font-family-satoshi">
            {selectedModel}
          </span>
          <span className="text-sm font-medium text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
            · {formatCost(m.totalCost)} · {m.requestCount} requests
          </span>
        </div>

        <UsagePieChart
          mode="categories"
          totals={{
            input: m.inputTokens,
            output: m.outputTokens,
            reasoning: m.reasoningTokens,
            cache: cacheTokens,
            inputBreakdown: m.inputBreakdown || EMPTY_INPUT_BREAKDOWN,
          }}
        />

        <CategoryPillBars
          totalTokens={m.totalTokens}
          totalCost={m.totalCost}
          inputTokens={m.inputTokens}
          outputTokens={m.outputTokens}
          reasoningTokens={m.reasoningTokens}
          cacheTokens={cacheTokens}
          inputBreakdown={m.inputBreakdown || EMPTY_INPUT_BREAKDOWN}
        />
      </div>
    );
  }

  // ── List view ─────────────────────────────────────────────────────────
  return (
    <div className="flex flex-col gap-8">
      <UsagePieChart
        mode="models"
        models={modelSlices}
        onSliceClick={(model) => setSelectedModel(model)}
      />

      <ModelSegmentedPillList
        byModel={usage.byModel}
        grandTotalTokens={grandTotalTokens}
        onModelClick={(model) => setSelectedModel(model)}
      />
    </div>
  );
};

export default memo(UsagePerModel);
