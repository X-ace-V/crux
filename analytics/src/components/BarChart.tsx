import { BarChart as RBarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts'

interface BarChartProps {
  data: Array<Record<string, unknown>>
  xKey: string
  yKey: string
  color?: string
  height?: number
}

const fmtDay = (v: unknown): string => {
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) {
    const d = new Date(v)
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  }
  return String(v)
}

export const BarChart = ({
  data,
  xKey,
  yKey,
  color = 'var(--color-accent)',
  height = 240,
}: BarChartProps) => {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <RBarChart data={data} margin={{ top: 10, right: 18, left: -12, bottom: 0 }}>
        <CartesianGrid stroke="var(--color-border)" strokeDasharray="2 4" vertical={false} />
        <XAxis
          dataKey={xKey}
          stroke="var(--color-text-faint)"
          fontSize={10}
          tickLine={false}
          axisLine={false}
          tickMargin={10}
          tickFormatter={fmtDay}
        />
        <YAxis
          stroke="var(--color-text-faint)"
          fontSize={10}
          tickLine={false}
          axisLine={false}
          width={42}
        />
        <Tooltip
          contentStyle={{
            background: 'var(--color-surface-hi)',
            border: '1px solid var(--color-border-hi)',
            borderRadius: '8px',
            fontSize: '12px',
            boxShadow: '0 8px 24px #0008',
          }}
          labelFormatter={fmtDay}
          labelStyle={{ color: 'var(--color-text-dim)', fontSize: '11px' }}
          itemStyle={{ color: 'var(--color-text)' }}
          cursor={{ fill: 'var(--color-surface-2)' }}
        />
        <Bar dataKey={yKey} fill={color} radius={[4, 4, 0, 0]} maxBarSize={32} />
      </RBarChart>
    </ResponsiveContainer>
  )
}
