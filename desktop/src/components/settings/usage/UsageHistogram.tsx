import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from "recharts";

export interface HistogramEntry {
  id: string;
  name: string;
  icon: string;
  input: number;
  output: number;
  reasoning: number;
  total: number;
}

interface UsageHistogramProps {
  data: HistogramEntry[];
  selectedProvider: string | null;
  onBarClick: (providerId: string) => void;
}

const COLORS = {
  input: "#4285f4",
  output: "#71a3f7",
  reasoning: "#a0c2fa",
};

const MIN_RATIOS: Record<string, number> = {
  input: 0.05,
  output: 0.10,
  reasoning: 0.05,
};

/** Create display values that guarantee minimum visibility for non-zero segments */
const balanceBarData = (data: HistogramEntry[]) => {
  return data.map((entry) => {
    const { input, output, reasoning, total } = entry;
    if (total <= 0) return { ...entry, _input: 0, _output: 0, _reasoning: 0 };

    const segments = [
      { key: "input", value: input, minRatio: MIN_RATIOS.input },
      { key: "output", value: output, minRatio: MIN_RATIOS.output },
      { key: "reasoning", value: reasoning, minRatio: MIN_RATIOS.reasoning },
    ];

    const active = segments.filter((s) => s.value > 0);
    const belowMin = active.filter((s) => s.value / total < s.minRatio);
    const aboveMin = active.filter((s) => s.value / total >= s.minRatio);

    if (belowMin.length === 0) {
      return { ...entry, _input: input, _output: output, _reasoning: reasoning };
    }

    const reserved = belowMin.reduce((sum, s) => sum + total * s.minRatio, 0);
    const aboveTotal = aboveMin.reduce((sum, s) => sum + s.value, 0);
    const remainingSpace = total - reserved;

    const result: Record<string, number> = {};
    for (const s of segments) {
      if (s.value <= 0) {
        result[s.key] = 0;
      } else if (s.value / total < s.minRatio) {
        result[s.key] = total * s.minRatio;
      } else {
        result[s.key] = aboveTotal > 0 ? (s.value / aboveTotal) * remainingSpace : s.value;
      }
    }

    return {
      ...entry,
      _input: result.input,
      _output: result.output,
      _reasoning: result.reasoning,
    };
  });
};

const formatTokens = (value: number): string => {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return value.toString();
};

/** Tooltip shows real values, not balanced display values */
const CustomTooltip = ({ active, payload, label }: any) => {
  if (!active || !payload?.length) return null;
  const entry = payload[0]?.payload;
  if (!entry) return null;

  return (
    <div className="bg-white dark:bg-[#1a1a1a] border border-[#e0e0e0] dark:border-[#333] rounded-lg px-3 py-2 shadow-lg">
      <p className="text-black dark:text-white text-sm font-bold mb-1 font-family-satoshi">
        {label}
      </p>
      {entry.input > 0 && (
        <p className="text-sm font-family-satoshi" style={{ color: COLORS.input }}>
          Input: {formatTokens(entry.input)}
        </p>
      )}
      {entry.output > 0 && (
        <p className="text-sm font-family-satoshi" style={{ color: COLORS.output }}>
          Output: {formatTokens(entry.output)}
        </p>
      )}
      {entry.reasoning > 0 && (
        <p className="text-sm font-family-satoshi" style={{ color: COLORS.reasoning }}>
          Reasoning: {formatTokens(entry.reasoning)}
        </p>
      )}
    </div>
  );
};

const UsageHistogram = ({
  data,
  selectedProvider,
  onBarClick,
}: UsageHistogramProps) => {
  const balanced = balanceBarData(data);

  const handleClick = (entry: any) => {
    if (entry?.id) onBarClick(entry.id);
  };

  const renderTick = (props: any) => {
    const { x, y, payload } = props;
    const entry = data.find((d) => d.name === payload.value);
    const isSelected = entry?.id === selectedProvider;

    return (
      <g transform={`translate(${x},${y})`}>
        {entry?.icon && (
          <image
            href={entry.icon}
            x={-8}
            y={6}
            width={16}
            height={16}
          />
        )}
        <text
          x={0}
          y={0}
          dy={32}
          textAnchor="middle"
          fontSize={11}
          fontWeight={isSelected ? 700 : 500}
          fill={isSelected ? "#4285f4" : "#999"}
        >
          {payload.value}
        </text>
      </g>
    );
  };

  return (
    <ResponsiveContainer width="100%" height={280}>
      <BarChart data={balanced} barCategoryGap="30%" maxBarSize={64}>
        <XAxis
          dataKey="name"
          tick={renderTick}
          tickLine={false}
          axisLine={false}
          interval={0}
          height={50}
        />
        <YAxis hide />
        <Tooltip
          content={<CustomTooltip />}
          cursor={{ fill: "rgba(128,128,128,0.08)" }}
        />
        <Bar
          dataKey="_input"
          stackId="stack"
          fill={COLORS.input}
          onClick={handleClick}
          cursor="pointer"
        />
        <Bar
          dataKey="_output"
          stackId="stack"
          fill={COLORS.output}
          onClick={handleClick}
          cursor="pointer"
        />
        <Bar
          dataKey="_reasoning"
          stackId="stack"
          fill={COLORS.reasoning}
          onClick={handleClick}
          cursor="pointer"
          radius={[4, 4, 0, 0]}
        />
      </BarChart>
    </ResponsiveContainer>
  );
};

export default UsageHistogram;
