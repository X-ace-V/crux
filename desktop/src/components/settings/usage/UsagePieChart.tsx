import { memo } from 'react';
/** Pie chart for total token distribution across input, output, and reasoning types. */

import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer } from "recharts";
import useIsMobile from "../../../hooks/useIsMobile";

interface UsagePieChartProps {
  input: number;
  output: number;
  reasoning: number;
}

const COLORS = {
  input: "#4285f4",
  output: "#71a3f7",
  reasoning: "#a0c2fa",
};

const LABELS: Record<string, string> = {
  input: "Input",
  output: "Output",
  reasoning: "Reasoning",
};

const MIN_SLICE_RATIOS: Record<string, number> = {
  input: 0.05,
  output: 0.10,
  reasoning: 0.05,
};

const DEFAULT_MIN_SLICE = 0.05;

const formatTokens = (value: number): string => {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return value.toString();
};

/** Tooltip always shows real values */
const CustomTooltip = ({ active, payload }: any) => {
  if (!active || !payload?.[0]) return null;
  const { payload: d } = payload[0];
  return (
    <div className="bg-white dark:bg-[#1a1a1a] border border-[#e0e0e0] dark:border-[#333] rounded-lg px-3 py-2 shadow-lg">
      <p className="text-black dark:text-white text-sm font-medium">
        {LABELS[d.name] || d.name}: {formatTokens(d.real)}
      </p>
    </div>
  );
};

/** Ensure every non-zero slice gets at least its minimum ratio of the pie */
const balancePieData = (
  data: { name: string; value: number }[]
): { name: string; value: number; real: number }[] => {
  const active = data.filter((d) => d.value > 0);
  if (active.length === 0) return [];

  const total = active.reduce((s, d) => s + d.value, 0);

  const getMinRatio = (name: string) => MIN_SLICE_RATIOS[name] ?? DEFAULT_MIN_SLICE;

  const belowMin = active.filter((d) => d.value / total < getMinRatio(d.name));
  const aboveMin = active.filter((d) => d.value / total >= getMinRatio(d.name));

  if (belowMin.length === 0) {
    return active.map((d) => ({ ...d, real: d.value }));
  }

  const reserved = belowMin.reduce((s, d) => s + total * getMinRatio(d.name), 0);
  const aboveTotal = aboveMin.reduce((s, d) => s + d.value, 0);
  const remainingSpace = total - reserved;

  return active.map((d) => {
    const minRatio = getMinRatio(d.name);
    if (d.value / total < minRatio) {
      return { name: d.name, value: total * minRatio, real: d.value };
    }
    return {
      name: d.name,
      value: aboveTotal > 0 ? (d.value / aboveTotal) * remainingSpace : d.value,
      real: d.value,
    };
  });
};

const UsagePieChart = ({ input, output, reasoning }: UsagePieChartProps) => {
  const isMobile = useIsMobile();
  const raw = [
    { name: "input", value: input },
    { name: "output", value: output },
    { name: "reasoning", value: reasoning },
  ];

  const data = balancePieData(raw);
  const isEmpty = data.length === 0;

  return (
    <div className={`flex ${isMobile ? 'flex-col items-center gap-4' : 'items-center justify-center gap-8'}`}>
      {/* Pie chart */}
      <div className={`${isMobile ? 'w-40 h-40' : 'w-48 h-48'} shrink-0`}>
        {isEmpty ? (
          <div className="w-full h-full flex items-center justify-center">
            <div className={`${isMobile ? 'w-32 h-32' : 'w-40 h-40'} rounded-full border-2 border-dashed border-[#333] flex items-center justify-center`}>
              <span className="text-sm text-dark-text-secondary">No data</span>
            </div>
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={data}
                cx="50%"
                cy="50%"
                innerRadius={0}
                outerRadius={isMobile ? 65 : 80}
                dataKey="value"
                stroke="none"
              >
                {data.map((entry) => (
                  <Cell
                    key={entry.name}
                    fill={COLORS[entry.name as keyof typeof COLORS]}
                  />
                ))}
              </Pie>
              <Tooltip content={<CustomTooltip />} />
            </PieChart>
          </ResponsiveContainer>
        )}
      </div>

      {/* Legend */}
      <div className={`flex ${isMobile ? 'flex-row gap-4' : 'flex-col gap-3'}`}>
        {Object.entries(COLORS).map(([key, color]) => (
          <div key={key} className="flex items-center gap-3">
            <div
              className="w-2.5 h-2.5 rounded-sm"
              style={{ backgroundColor: color }}
            />
            <span className="text-sm font-medium text-light-text-primary dark:text-white font-family-satoshi">
              {LABELS[key]}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
};

export default memo(UsagePieChart);
