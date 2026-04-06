/** Per-provider usage view — histogram with drilldown detail panel and per-provider token bars. */

import { useEffect, useState, memo} from "react";
import { fetchTotalUsage, type TotalUsageData, type ModelTotalUsage } from "../../../api/coworkApi";
import { MODEL_PROVIDERS } from "../../chat/ModelSelectMenu";
import { useTheme } from "../../../context/ThemeContext";
import UsageHistogram, { type HistogramEntry } from "./UsageHistogram";
import UsageProviderDetail, { type ModelEntry } from "./UsageProviderDetail";
import UsageTokenBar from "./UsageTokenBar";
import useIsMobile from "../../../hooks/useIsMobile";

const PROVIDER_COLORS: Record<string, string> = {
  openai: "#10a37f",
  anthropic: "#d97706",
  google: "#4285f4",
  deepseek: "#4d6bfe",
  moonshot: "#6366f1",
  zai: "#06b6d4",
  minimax: "#f43f5e",
  grok: "#ef4444",
  qwen: "#8b5cf6",
};

const FALLBACK_COLOR = "#6b7280";

const LEGEND = [
  { label: "Input", color: "#4285f4" },
  { label: "Output", color: "#71a3f7" },
  { label: "Reasoning", color: "#a0c2fa" },
];

interface ProviderAggregation {
  id: string;
  name: string;
  darkIcon: string;
  lightIcon: string;
  totalCost: number;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  requestCount: number;
}

const aggregateByProvider = (
  byModel: Record<string, ModelTotalUsage>
): ProviderAggregation[] => {
  const map = new Map<string, ProviderAggregation>();

  for (const [, usage] of Object.entries(byModel)) {
    const providerId = usage.provider || "unknown";
    const provider = MODEL_PROVIDERS.find((p) => p.id === providerId);

    const existing = map.get(providerId);
    if (existing) {
      existing.totalCost += usage.totalCost;
      existing.totalTokens += usage.totalTokens;
      existing.inputTokens += usage.inputTokens;
      existing.outputTokens += usage.outputTokens;
      existing.reasoningTokens += usage.reasoningTokens;
      existing.requestCount += usage.requestCount;
    } else {
      map.set(providerId, {
        id: providerId,
        name: provider?.name || providerId,
        darkIcon: provider?.darkIcon || "",
        lightIcon: provider?.lightIcon || "",
        totalCost: usage.totalCost,
        totalTokens: usage.totalTokens,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        reasoningTokens: usage.reasoningTokens,
        requestCount: usage.requestCount,
      });
    }
  }

  return Array.from(map.values());
};

/** Get individual model entries for a specific provider from byModel */
const getModelsForProvider = (
  byModel: Record<string, ModelTotalUsage>,
  providerId: string
): ModelEntry[] => {
  return Object.entries(byModel)
    .filter(([, usage]) => usage.provider === providerId)
    .map(([modelName, usage]) => ({
      name: modelName,
      totalCost: usage.totalCost,
      totalTokens: usage.totalTokens,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      reasoningTokens: usage.reasoningTokens,
    }));
};

const UsagePerModel = () => {
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const isMobile = useIsMobile();

  const [usage, setUsage] = useState<TotalUsageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedProvider, setSelectedProvider] = useState<string | null>(null);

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

  if (!usage || Object.keys(usage.byModel).length === 0) {
    return (
      <div className="flex items-center justify-center py-20">
        <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
          No model usage data yet
        </p>
      </div>
    );
  }

  const providers = aggregateByProvider(usage.byModel);
  const grandTotal = providers.reduce((sum, p) => sum + p.totalTokens, 0);

  const histogramData: HistogramEntry[] = providers.map((p) => ({
    id: p.id,
    name: p.name,
    icon: isDark ? p.darkIcon : p.lightIcon,
    input: p.inputTokens,
    output: p.outputTokens,
    reasoning: p.reasoningTokens,
    total: p.totalTokens,
  }));

  const selectedProviderData = selectedProvider
    ? providers.find((p) => p.id === selectedProvider) || null
    : null;

  const providerModels =
    selectedProvider && usage
      ? getModelsForProvider(usage.byModel, selectedProvider)
      : [];

  const handleBarClick = (providerId: string) => {
    setSelectedProvider((prev) => (prev === providerId ? null : providerId));
  };

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        {LEGEND.map((item) => (
          <div key={item.label} className="flex items-center gap-2">
            <div
              className="w-2.5 h-2.5 rounded-sm"
              style={{ backgroundColor: item.color }}
            />
            <span className="text-sm font-medium text-light-text-primary dark:text-white font-family-satoshi">
              {item.label}
            </span>
          </div>
        ))}
      </div>

      <div className={`flex ${isMobile ? 'flex-col gap-6' : 'items-start gap-6'}`}>
        <div className={selectedProviderData && !isMobile ? "flex-1 min-w-0" : "w-full"}>
          <UsageHistogram
            data={histogramData}
            selectedProvider={selectedProvider}
            onBarClick={handleBarClick}
          />
        </div>

        {selectedProviderData && (
          <div className={isMobile ? "w-full" : "w-80 shrink-0"}>
            <UsageProviderDetail
              key={selectedProvider}
              providerName={selectedProviderData.name}
              providerIcon={
                isDark
                  ? selectedProviderData.darkIcon
                  : selectedProviderData.lightIcon
              }
              models={providerModels}
            />
          </div>
        )}
      </div>

      <div className="flex flex-col gap-4">
        {providers.map((p) => (
          <UsageTokenBar
            key={p.id}
            label={p.name}
            icon={isDark ? p.darkIcon : p.lightIcon}
            value={p.totalTokens}
            total={grandTotal}
            color={PROVIDER_COLORS[p.id] || FALLBACK_COLOR}
            cost={p.totalCost}
            segments={[
              { value: p.inputTokens, color: "#4285f4" },
              { value: p.outputTokens, color: "#71a3f7", minPct: 10 },
              { value: p.reasoningTokens, color: "#a0c2fa", minPct: 5 },
            ]}
          />
        ))}
      </div>
    </div>
  );
};

export default memo(UsagePerModel);
