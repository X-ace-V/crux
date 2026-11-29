/**
 * Total Usage tab. Always shows the category pie (Cache / Input with
 * sub-distribution / Output / Reasoning) and the category pill-bar
 * breakdown underneath. The per-model pie lives on the Per-Model tab.
 */

import { memo } from "react";
import UsagePieChart from "./UsagePieChart";
import CategoryPillBars from "./CategoryPillBars";
import { UsageTotalSkeleton } from "./UsageSkeleton";
import {
  fetchTotalUsage,
  type TotalUsageData,
  EMPTY_INPUT_BREAKDOWN,
  EMPTY_COST_BREAKDOWN,
} from "../../../api/workspaceApi";
import { formatCost } from "./usageColors";
import { useSettingsResource } from "../../../lib/settingsCache";

const UsageTotal = () => {
  // Usage accrues over time, so this is "nursing": the cached value renders
  // instantly on revisit, then a background revalidate refreshes it. Shares the
  // key with the Per-Provider tab and Activity, so they dedupe one fetch.
  const { data: usage, isLoading: loading, error } = useSettingsResource<TotalUsageData>(
    "settings:usage:total",
    fetchTotalUsage,
    { revalidate: true },
  );

  if (loading) {
    return <UsageTotalSkeleton />;
  }

  if (error && !usage) {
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
    costBreakdown,
  } = usage;

  const cacheTokens = (cacheReadTokens || 0) + (cacheWriteTokens || 0);

  return (
    <div className="flex flex-col gap-8">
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
        inputTokens={inputTokens}
        outputTokens={outputTokens}
        reasoningTokens={reasoningTokens}
        cacheTokens={cacheTokens}
        inputBreakdown={inputBreakdown || EMPTY_INPUT_BREAKDOWN}
        costBreakdown={costBreakdown || EMPTY_COST_BREAKDOWN}
      />
    </div>
  );
};

export default memo(UsageTotal);
