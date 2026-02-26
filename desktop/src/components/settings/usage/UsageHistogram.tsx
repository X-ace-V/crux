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
  input: "#a0c2fa",
  output: "#71a3f7",
  reasoning: "#4285f4",
};

const formatTokens = (value: number): string => {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return value.toString();
};

const CustomTooltip = ({ active, payload, label }: any) => {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-white dark:bg-[#1a1a1a] border border-[#e0e0e0] dark:border-[#333] rounded-lg px-3 py-2 shadow-lg">
      <p className="text-black dark:text-white text-sm font-bold mb-1 font-family-satoshi">
        {label}
      </p>
      {payload.map((entry: any) => (
        <p
          key={entry.dataKey}
          className="text-sm font-family-satoshi"
          style={{ color: entry.fill }}
        >
          {entry.dataKey.charAt(0).toUpperCase() + entry.dataKey.slice(1)}:{" "}
          {formatTokens(entry.value)}
        </p>
      ))}
    </div>
  );
};

const UsageHistogram = ({
  data,
  selectedProvider,
  onBarClick,
}: UsageHistogramProps) => {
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
      <BarChart data={data} barCategoryGap="30%" maxBarSize={64}>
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
          dataKey="input"
          stackId="stack"
          fill={COLORS.input}
          onClick={handleClick}
          cursor="pointer"
        />
        <Bar
          dataKey="output"
          stackId="stack"
          fill={COLORS.output}
          onClick={handleClick}
          cursor="pointer"
        />
        <Bar
          dataKey="reasoning"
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
