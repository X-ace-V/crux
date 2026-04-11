/**
 * Total Usage tab. Sunburst pie of Cache / Input (with sub-distribution) /
 * Output / Reasoning, with the full category pill-bar breakdown underneath.
 */

import { memo, useEffect, useMemo, useState } from "react";
import UsagePieChart, { type ModelSlice } from "./UsagePieChart";
import CategoryPillBars from "./CategoryPillBars";
import { fetchTotalUsage, type TotalUsageData, EMPTY_INPUT_BREAKDOWN } from "../../../api/coworkApi";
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

const UsageTotal = () => {
  const [usage, setUsage] = useState<TotalUsageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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

  const modelCount = usage ? Object.keys(usage.byModel).length : 0;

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

  if (!usage || usage.totalTokens === 0) {
    return (
      <div className="flex items-center justify-center py-20">
        <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
          No usage data yet
        </p>
      </div>
    );
  }

  const {
    inputTokens,
    outputTokens,
    reasoningTokens,
    cacheReadTokens,
    cacheWriteTokens,
    totalTokens,
    totalCost,
    requestCount,
    inputBreakdown,
  } = usage;

  const cacheTokens = (cacheReadTokens || 0) + (cacheWriteTokens || 0);

  return (
    <div className="flex flex-col gap-8">
      {/* Pie: category-mode if single model, otherwise per-model slices */}
      {modelCount <= 1 ? (
        <UsagePieChart
          mode="categories"
          totals={{
            input: inputTokens,
            output: outputTokens,
            reasoning: reasoningTokens,
            cache: cacheTokens,
            inputBreakdown: inputBreakdown || EMPTY_INPUT_BREAKDOWN,
          }}
        />
      ) : (
        <UsagePieChart mode="models" models={modelSlices} />
      )}

      <div className="flex flex-wrap items-center gap-x-12 gap-y-2">
        <p className="text-sm font-family-satoshi">
          <span className="text-light-text-secondary dark:text-dark-text-secondary">
            Total Cost :{" "}
          </span>
          <span className="font-bold text-light-text-primary dark:text-white">
            {formatCost(totalCost)}
          </span>
        </p>
        <p className="text-sm font-family-satoshi">
          <span className="text-light-text-secondary dark:text-dark-text-secondary">
            Total Requests :{" "}
          </span>
          <span className="font-bold text-light-text-primary dark:text-white">
            {requestCount}
          </span>
        </p>
      </div>

      <CategoryPillBars
        totalTokens={totalTokens}
        totalCost={totalCost}
        inputTokens={inputTokens}
        outputTokens={outputTokens}
        reasoningTokens={reasoningTokens}
        cacheTokens={cacheTokens}
        inputBreakdown={inputBreakdown || EMPTY_INPUT_BREAKDOWN}
      />
    </div>
  );
};

export default memo(UsageTotal);
