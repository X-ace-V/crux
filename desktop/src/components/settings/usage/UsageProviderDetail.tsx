/**
 * Drilldown panel for a single provider — level 1 shows per-model distribution,
 * clicking a model drills into level 2 (input/output/reasoning) with a token/cost toggle.
 */

import { useState, memo} from "react";
import {
  PieChart,
  Pie,
  Cell,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import useIsMobile from "../../../hooks/useIsMobile";

export interface ModelEntry {
  name: string;
  totalCost: number;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
}

interface UsageProviderDetailProps {
  providerName: string;
  providerIcon: string;
  models: ModelEntry[];
}

const MODEL_PIE_COLORS = [
  "#4285f4", "#34a853", "#fbbc04", "#ea4335",
  "#a142f4", "#24c1e0", "#f538a0", "#ff6d01",
  "#0d9488", "#7c3aed", "#db2777", "#ca8a04",
];

const TOKEN_TYPE_COLORS: Record<string, string> = {
  Input: "#4285f4",
  Output: "#71a3f7",
  Reasoning: "#a0c2fa",
};

const MIN_SLICE_RATIOS: Record<string, number> = {
  Input: 0.05,
  Output: 0.10,
  Reasoning: 0.05,
};

const DEFAULT_MIN_SLICE = 0.05;

/** Ensure every non-zero slice gets at least its minimum ratio visibility */
const balancePieData = (
  data: any[]
): any[] => {
  const active = data.filter((d) => d.value > 0);
  if (active.length === 0) return [];

  const total = active.reduce((s: number, d: any) => s + d.value, 0);

  const getMinRatio = (name: string) => MIN_SLICE_RATIOS[name] ?? DEFAULT_MIN_SLICE;

  const belowMin = active.filter((d) => d.value / total < getMinRatio(d.name));
  const aboveMin = active.filter((d) => d.value / total >= getMinRatio(d.name));

  if (belowMin.length === 0) {
    return active.map((d) => ({ ...d, _real: d.value }));
  }

  const reserved = belowMin.reduce((s: number, d: any) => s + total * getMinRatio(d.name), 0);
  const aboveTotal = aboveMin.reduce((s: number, d: any) => s + d.value, 0);
  const remainingSpace = total - reserved;

  return active.map((d) => {
    const minRatio = getMinRatio(d.name);
    if (d.value / total < minRatio) {
      return { ...d, _real: d.value, value: total * minRatio };
    }
    return {
      ...d,
      _real: d.value,
      value: aboveTotal > 0 ? (d.value / aboveTotal) * remainingSpace : d.value,
    };
  });
};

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

/** Level 1 tooltip — full model breakdown (uses real values, not balanced display values). */
const ProviderTooltip = ({ active, payload }: any) => {
  if (!active || !payload?.[0]) return null;
  const d = payload[0].payload;
  return (
    <div className="bg-white dark:bg-[#1a1a1a] border border-[#e0e0e0] dark:border-[#333] rounded-lg px-3 py-2 shadow-lg">
      <p className="text-black dark:text-white text-sm font-bold mb-1 font-family-satoshi">
        {d.name}
      </p>
      <p className="text-xs font-family-satoshi text-[#4285f4]">
        Input: {formatTokens(d.inputTokens)}
      </p>
      <p className="text-xs font-family-satoshi text-[#71a3f7]">
        Output: {formatTokens(d.outputTokens)}
      </p>
      <p className="text-xs font-family-satoshi text-[#a0c2fa]">
        Reasoning: {formatTokens(d.reasoningTokens)}
      </p>
      <p className="text-xs font-family-satoshi text-light-text-secondary dark:text-dark-text-secondary mt-1">
        Cost: {formatCost(d.totalCost)}
      </p>
    </div>
  );
};

/** Level 2 tooltip — single token type or cost (uses _real for accurate display). */
const ModelTooltip = ({
  active,
  payload,
  viewMode,
}: any) => {
  if (!active || !payload?.[0]) return null;
  const d = payload[0].payload;
  const real = d._real ?? payload[0].value;
  return (
    <div className="bg-white dark:bg-[#1a1a1a] border border-[#e0e0e0] dark:border-[#333] rounded-lg px-3 py-2 shadow-lg">
      <p
        className="text-sm font-medium font-family-satoshi"
        style={{ color: TOKEN_TYPE_COLORS[d.name] || "#999" }}
      >
        {d.name}: {viewMode === "token" ? formatTokens(real) : formatCost(real)}
      </p>
    </div>
  );
};

const UsageProviderDetail = ({
  providerName,
  providerIcon,
  models,
}: UsageProviderDetailProps) => {
  const isMobile = useIsMobile();
  const [viewMode, setViewMode] = useState<"token" | "cost">("token");
  const [selectedModel, setSelectedModel] = useState<string | null>(null);

  const selectedModelData = selectedModel
    ? models.find((m) => m.name === selectedModel) || null
    : null;

  // Stable colour assignment so each model keeps the same dot colour
  const modelColorMap = new Map(
    models.map((m, i) => [m.name, MODEL_PIE_COLORS[i % MODEL_PIE_COLORS.length]])
  );

  // Level 1: per-model breakdown / Level 2: token type breakdown for selected model
  let pieData: any[];
  let pieColors: string[];

  if (selectedModelData) {
    // Level 2: input / output / reasoning for the selected model
    if (viewMode === "token") {
      pieData = [
        { name: "Input", value: selectedModelData.inputTokens },
        { name: "Output", value: selectedModelData.outputTokens },
        { name: "Reasoning", value: selectedModelData.reasoningTokens },
      ].filter((d) => d.value > 0);
    } else {
      const t = selectedModelData.totalTokens;
      const r = t > 0 ? selectedModelData.totalCost / t : 0;
      pieData = [
        { name: "Input", value: selectedModelData.inputTokens * r },
        { name: "Output", value: selectedModelData.outputTokens * r },
        { name: "Reasoning", value: selectedModelData.reasoningTokens * r },
      ].filter((d) => d.value > 0);
    }
    pieColors = [
      TOKEN_TYPE_COLORS.Input,
      TOKEN_TYPE_COLORS.Output,
      TOKEN_TYPE_COLORS.Reasoning,
    ];
  } else {
    // Level 1: per-model distribution
    pieData = models
      .map((m) => ({
        name: m.name,
        value: viewMode === "token" ? m.totalTokens : m.totalCost,
        inputTokens: m.inputTokens,
        outputTokens: m.outputTokens,
        reasoningTokens: m.reasoningTokens,
        totalCost: m.totalCost,
      }))
      .filter((d) => d.value > 0);
    pieColors = MODEL_PIE_COLORS;
  }

  const balancedPieData = balancePieData(pieData);
  const isEmpty = balancedPieData.length === 0;

  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          {providerIcon && (
            <img src={providerIcon} alt={providerName} className="w-5 h-5" />
          )}
          <span className="text-sm font-bold text-light-text-primary dark:text-white font-family-satoshi">
            {providerName}
          </span>
        </div>
        {selectedModelData && (
          <div className="flex rounded-lg border border-[#d0d0d0] dark:border-[#3a3a3a] overflow-hidden">
            <button
              onClick={() => setViewMode("token")}
              className={`px-3 py-1 text-xs font-family-satoshi cursor-pointer transition-colors ${
                viewMode === "token"
                  ? "bg-[#4285f4] text-white"
                  : "text-light-text-secondary dark:text-dark-text-secondary hover:bg-[#f0f0f0] dark:hover:bg-[#2a2a2a]"
              }`}
            >
              Token
            </button>
            <button
              onClick={() => setViewMode("cost")}
              className={`px-3 py-1 text-xs font-family-satoshi cursor-pointer transition-colors ${
                viewMode === "cost"
                  ? "bg-[#4285f4] text-white"
                  : "text-light-text-secondary dark:text-dark-text-secondary hover:bg-[#f0f0f0] dark:hover:bg-[#2a2a2a]"
              }`}
            >
              Cost
            </button>
          </div>
        )}
      </div>

      <div className={`flex ${isMobile ? 'flex-col items-center gap-4' : 'items-start gap-4'}`}>
        <div className={`${isMobile ? 'w-40 h-40' : 'w-44 h-44'} shrink-0`}>
          {isEmpty ? (
            <div className="w-full h-full flex items-center justify-center">
              <div className={`${isMobile ? 'w-32 h-32' : 'w-36 h-36'} rounded-full border-2 border-dashed border-[#333] flex items-center justify-center`}>
                <span className="text-xs text-dark-text-secondary font-family-satoshi">
                  No data
                </span>
              </div>
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={balancedPieData}
                  cx="50%"
                  cy="50%"
                  innerRadius={0}
                  outerRadius={isMobile ? 65 : 72}
                  dataKey="value"
                  stroke="none"
                >
                  {balancedPieData.map((_, i) => (
                    <Cell
                      key={i}
                      fill={pieColors[i % pieColors.length]}
                    />
                  ))}
                </Pie>
                <Tooltip
                  content={
                    selectedModelData ? (
                      <ModelTooltip viewMode={viewMode} />
                    ) : (
                      <ProviderTooltip />
                    )
                  }
                />
              </PieChart>
            </ResponsiveContainer>
          )}
        </div>

        <div className="flex flex-col gap-1 pt-2 min-w-0 flex-1">
          {models.map((m) => {
            const isActive = selectedModel === m.name;
            return (
              <button
                key={m.name}
                onClick={() =>
                  setSelectedModel((prev) =>
                    prev === m.name ? null : m.name
                  )
                }
                className={`
                  flex items-center gap-2 px-2 py-1.5 rounded-md text-left cursor-pointer transition-colors
                  ${
                    isActive
                      ? "bg-[#4285f4]/15 dark:bg-[#4285f4]/20"
                      : "hover:bg-[#f0f0f0] dark:hover:bg-[#2a2a2a]"
                  }
                `}
              >
                <div
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{
                    backgroundColor: modelColorMap.get(m.name),
                  }}
                />
                <span
                  className={`text-xs font-family-satoshi truncate ${
                    isActive
                      ? "font-bold text-[#4285f4]"
                      : "text-light-text-primary dark:text-white"
                  }`}
                >
                  {m.name}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default memo(UsageProviderDetail);
