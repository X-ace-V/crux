/** Aggregated usage dashboard — pie chart, cost/request summary, and per-token-type bars. */

import { useEffect, useState, memo} from "react";
import UsagePieChart from "./UsagePieChart";
import UsageTokenBar from "./UsageTokenBar";
import { fetchTotalUsage, type TotalUsageData } from "../../../api/coworkApi";

const COLORS = {
  input: "#4285f4",
  output: "#71a3f7",
  reasoning: "#a0c2fa",
};

const formatCost = (cost: number): string => {
  if (cost >= 1) return `$${cost.toFixed(2)}`;
  if (cost >= 0.01) return `$${cost.toFixed(4)}`;
  return `$${cost.toFixed(6)}`;
};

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

  if (!usage) return null;

  const { inputTokens, outputTokens, reasoningTokens, totalTokens, totalCost, requestCount } = usage;

  // Estimate per-type cost proportionally (backend doesn't break cost down by type)
  const costRatio = totalTokens > 0 ? totalCost / totalTokens : 0;
  const inputCost = inputTokens * costRatio;
  const outputCost = outputTokens * costRatio;
  const reasoningCost = reasoningTokens * costRatio;

  return (
    <div className="flex flex-col gap-8">
      <UsagePieChart
        input={inputTokens}
        output={outputTokens}
        reasoning={reasoningTokens}
      />

      <div className="flex flex-wrap items-center gap-x-12 gap-y-2">
        <p className="text-sm font-family-satoshi">
          <span className="text-light-text-secondary dark:text-dark-text-secondary">Total Cost : </span>
          <span className="font-bold text-light-text-primary dark:text-white">{formatCost(totalCost)}</span>
        </p>
        <p className="text-sm font-family-satoshi">
          <span className="text-light-text-secondary dark:text-dark-text-secondary">Total Requests : </span>
          <span className="font-bold text-light-text-primary dark:text-white">{requestCount}</span>
        </p>
      </div>

      <div className="flex flex-col gap-4">
        <UsageTokenBar
          label="Input"
          value={inputTokens}
          total={totalTokens}
          color={COLORS.input}
          cost={inputCost}
        />
        <UsageTokenBar
          label="Output"
          value={outputTokens}
          total={totalTokens}
          color={COLORS.output}
          cost={outputCost}
          minPercent={20}
        />
        <UsageTokenBar
          label="Reasoning"
          value={reasoningTokens}
          total={totalTokens}
          color={COLORS.reasoning}
          cost={reasoningCost}
          minPercent={10}
        />
      </div>
    </div>
  );
};

export default memo(UsageTotal);
