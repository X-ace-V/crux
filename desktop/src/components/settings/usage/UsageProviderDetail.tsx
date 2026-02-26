import { useState } from "react";
import {
  PieChart,
  Pie,
  Cell,
  Tooltip,
  ResponsiveContainer,
} from "recharts";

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
  Input: "#a0c2fa",
  Output: "#71a3f7",
  Reasoning: "#4285f4",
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

// Level 1 tooltip — shows full model breakdown
const ProviderTooltip = ({ active, payload }: any) => {
  if (!active || !payload?.[0]) return null;
  const d = payload[0].payload;
  return (
    <div className="bg-white dark:bg-[#1a1a1a] border border-[#e0e0e0] dark:border-[#333] rounded-lg px-3 py-2 shadow-lg">
      <p className="text-black dark:text-white text-sm font-bold mb-1 font-family-satoshi">
        {d.name}
      </p>
      <p className="text-xs font-family-satoshi text-[#a0c2fa]">
        Input: {formatTokens(d.inputTokens)}
      </p>
      <p className="text-xs font-family-satoshi text-[#71a3f7]">
        Output: {formatTokens(d.outputTokens)}
      </p>
      <p className="text-xs font-family-satoshi text-[#4285f4]">
        Reasoning: {formatTokens(d.reasoningTokens)}
      </p>
      <p className="text-xs font-family-satoshi text-light-text-secondary dark:text-dark-text-secondary mt-1">
        Cost: {formatCost(d.totalCost)}
      </p>
    </div>
  );
};

// Level 2 tooltip — single token type or cost
const ModelTooltip = ({
  active,
  payload,
  viewMode,
}: any) => {
  if (!active || !payload?.[0]) return null;
  const { name, value } = payload[0];
  return (
    <div className="bg-white dark:bg-[#1a1a1a] border border-[#e0e0e0] dark:border-[#333] rounded-lg px-3 py-2 shadow-lg">
      <p
        className="text-sm font-medium font-family-satoshi"
        style={{ color: TOKEN_TYPE_COLORS[name] || "#999" }}
      >
        {name}: {viewMode === "token" ? formatTokens(value) : formatCost(value)}
      </p>
    </div>
  );
};

const UsageProviderDetail = ({
  providerName,
  providerIcon,
  models,
}: UsageProviderDetailProps) => {
  const [viewMode, setViewMode] = useState<"token" | "cost">("token");
  const [selectedModel, setSelectedModel] = useState<string | null>(null);

  const selectedModelData = selectedModel
    ? models.find((m) => m.name === selectedModel) || null
    : null;

  // Build color map for model list dots
  const modelColorMap = new Map(
    models.map((m, i) => [m.name, MODEL_PIE_COLORS[i % MODEL_PIE_COLORS.length]])
  );

  // Determine pie data based on level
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

  const isEmpty = pieData.length === 0;

  return (
    <div className="flex flex-col">
      {/* Header: icon + name + toggle (toggle only in Level 2) */}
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

      {/* Pie chart + Model list */}
      <div className="flex items-start gap-4">
        {/* Pie chart */}
        <div className="w-44 h-44 shrink-0">
          {isEmpty ? (
            <div className="w-full h-full flex items-center justify-center">
              <div className="w-36 h-36 rounded-full border-2 border-dashed border-[#333] flex items-center justify-center">
                <span className="text-xs text-dark-text-secondary font-family-satoshi">
                  No data
                </span>
              </div>
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={pieData}
                  cx="50%"
                  cy="50%"
                  innerRadius={0}
                  outerRadius={72}
                  dataKey="value"
                  stroke="none"
                >
                  {pieData.map((_, i) => (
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

        {/* Model list */}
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

export default UsageProviderDetail;
