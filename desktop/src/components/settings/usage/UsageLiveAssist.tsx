/**
 * Live Assist Usage tab. Lifetime totals for Live Assist hints — separate
 * from the regular agent's analytics. Live Assist only emits input + output
 * tokens (no cache, no reasoning, no input sub-breakdown), so those slices
 * always render as zero. Layout mirrors the Per-Provider tab so per-model
 * drill-down works the same way.
 */

import { memo, useMemo, useState } from "react";
import UsagePieChart, { type ModelSlice } from "./UsagePieChart";
import ModelSegmentedPillList from "./ModelSegmentedPillList";
import CategoryPillBars from "./CategoryPillBars";
import { UsagePerModelSkeleton } from "./UsageSkeleton";
import {
  fetchLiveAssistTotalUsage,
  fetchProviders,
  type TotalUsageData,
  EMPTY_INPUT_BREAKDOWN,
  EMPTY_COST_BREAKDOWN,
} from "../../../api/workspaceApi";
import type { ProviderStatus } from "../../../types/workspace";
import ProviderLogo from "../../common/ProviderLogo";
import { useTheme } from "../../../context/ThemeContext";
import { formatCost, providerColor } from "./usageColors";
import { resolveProviderMeta } from "./providerMeta";
import { useSettingsResource } from "../../../lib/settingsCache";

const UsageLiveAssist = () => {
  const { theme } = useTheme();
  const isDark = theme === "dark";

  // Cached + background-revalidated (Live Assist has its own usage totals).
  const { data: usage, isLoading: loading, error } = useSettingsResource<TotalUsageData>(
    "settings:usage:liveAssist",
    fetchLiveAssistTotalUsage,
    { revalidate: true },
  );
  // Live provider list — supplies each provider's models.dev logo + name.
  const { data: providers } = useSettingsResource<ProviderStatus[]>(
    "settings:providers",
    fetchProviders,
    { revalidate: true },
  );
  const [selectedModel, setSelectedModel] = useState<string | null>(null);

  const providerSlices = useMemo<ModelSlice[]>(() => {
    if (!usage) return [];
    const byProvider = new Map<string, number>();
    for (const [, u] of Object.entries(usage.byModel)) {
      const pid = u.provider || "unknown";
      byProvider.set(pid, (byProvider.get(pid) || 0) + u.totalTokens);
    }
    return Array.from(byProvider.entries())
      .map(([pid, tokens]) => {
        const meta = resolveProviderMeta(pid, providers, isDark);
        return {
          id: pid,
          label: meta.name,
          tokens,
          color: providerColor(pid),
          icon: meta.icon ?? undefined,
        };
      })
      .sort((a, b) => b.tokens - a.tokens);
  }, [usage, providers, isDark]);

  if (loading) {
    return <UsagePerModelSkeleton />;
  }

  if (error && !usage) {
    return (
      <div className="flex items-center justify-center py-20">
        <p className="text-sm text-red-400">Failed to load Live Assist usage</p>
      </div>
    );
  }

  if (!usage || Object.keys(usage.byModel).length === 0) {
    return (
      <div className="flex items-center justify-center py-20">
        <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
          No Live Assist usage yet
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
    const providerMeta = resolveProviderMeta(m.provider, providers, isDark);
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
          <ProviderLogo name={providerMeta.name} src={providerMeta.icon ?? undefined} bare size={22} />
          <span className="text-base font-semibold text-light-text-primary dark:text-white font-family-satoshi">
            {selectedModel}
          </span>
          <span className="text-sm font-medium text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
            · {formatCost(m.totalCost)} · {m.requestCount} hints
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
          inputTokens={m.inputTokens}
          outputTokens={m.outputTokens}
          reasoningTokens={m.reasoningTokens}
          cacheTokens={cacheTokens}
          inputBreakdown={m.inputBreakdown || EMPTY_INPUT_BREAKDOWN}
          costBreakdown={m.costBreakdown || EMPTY_COST_BREAKDOWN}
        />
      </div>
    );
  }

  // ── List view ─────────────────────────────────────────────────────────
  return (
    <div className="flex flex-col gap-8">
      <UsagePieChart mode="models" models={providerSlices} />

      <div className="flex flex-wrap items-center gap-x-12 gap-y-2">
        <p className="text-sm font-family-satoshi">
          <span className="text-light-text-secondary dark:text-dark-text-secondary">
            Total Cost :{" "}
          </span>
          <span className="font-bold text-light-text-primary dark:text-white">
            {formatCost(usage.totalCost)}
          </span>
        </p>
        <p className="text-sm font-family-satoshi">
          <span className="text-light-text-secondary dark:text-dark-text-secondary">
            Total Hints :{" "}
          </span>
          <span className="font-bold text-light-text-primary dark:text-white">
            {usage.requestCount}
          </span>
        </p>
      </div>

      <ModelSegmentedPillList
        byModel={usage.byModel}
        grandTotalTokens={grandTotalTokens}
        providers={providers}
        onModelClick={(model) => setSelectedModel(model)}
      />
    </div>
  );
};

export default memo(UsageLiveAssist);
