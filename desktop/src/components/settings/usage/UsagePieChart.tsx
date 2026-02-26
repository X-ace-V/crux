import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer } from "recharts";

interface UsagePieChartProps {
  input: number;
  output: number;
  reasoning: number;
}

const COLORS = {
  input: "#a0c2fa",
  output: "#71a3f7",
  reasoning: "#4285f4",
};

const LABELS: Record<string, string> = {
  input: "Input",
  output: "Output",
  reasoning: "Reasoning",
};

const formatTokens = (value: number): string => {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return value.toString();
};

const CustomTooltip = ({ active, payload }: any) => {
  if (!active || !payload?.[0]) return null;
  const { name, value } = payload[0];
  return (
    <div className="bg-white dark:bg-[#1a1a1a] border border-[#e0e0e0] dark:border-[#333] rounded-lg px-3 py-2 shadow-lg">
      <p className="text-black dark:text-white text-sm font-medium">
        {LABELS[name] || name}: {formatTokens(value)}
      </p>
    </div>
  );
};

const UsagePieChart = ({ input, output, reasoning }: UsagePieChartProps) => {
  const data = [
    { name: "input", value: input },
    { name: "output", value: output },
    { name: "reasoning", value: reasoning },
  ].filter((d) => d.value > 0);

  const isEmpty = data.length === 0;

  return (
    <div className="flex items-center justify-center gap-8">
      {/* Pie chart on the left */}
      <div className="w-48 h-48 shrink-0">
        {isEmpty ? (
          <div className="w-full h-full flex items-center justify-center">
            <div className="w-40 h-40 rounded-full border-2 border-dashed border-[#333] flex items-center justify-center">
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
                outerRadius={80}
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

      {/* Legend on the right — vertical list */}
      <div className="flex flex-col gap-3">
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

export default UsagePieChart;
