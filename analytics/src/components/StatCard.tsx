import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Sparkline } from './Sparkline'
import { computeTrend } from '../lib/format'

interface StatCardProps {
  label: string
  value: string | number
  /** Optional comparison for trend arrow */
  previous?: number
  current?: number
  /** Inverts the trend color (e.g. errors going up = bad) */
  invertTrend?: boolean
  /** Sparkline data — last 7 days */
  sparkline?: number[]
  /** Tooltip text — explains the metric in plain English */
  hint?: string
  /** Optional icon shown next to the label */
  icon?: LucideIcon
  /** Color tint for the sparkline + accent */
  tint?: 'default' | 'success' | 'warn' | 'error'
}

const tintColors = {
  default: 'var(--color-accent)',
  success: 'var(--color-success)',
  warn:    'var(--color-warn)',
  error:   'var(--color-error)',
}

export const StatCard = ({
  label,
  value,
  previous,
  current,
  invertTrend = false,
  sparkline,
  hint,
  icon: Icon,
  tint = 'default',
}: StatCardProps) => {
  const trend = current !== undefined && previous !== undefined
    ? computeTrend(current, previous)
    : null

  // Color: up=success/down=error by default, inverted for "bad if up" metrics like errors
  const trendColor = trend
    ? trend.direction === 'flat'
      ? 'text-[var(--color-text-faint)]'
      : (trend.direction === 'up') !== invertTrend
        ? 'text-[var(--color-success)]'
        : 'text-[var(--color-error)]'
    : ''

  const TrendIcon =
    trend?.direction === 'up'   ? ArrowUpRight :
    trend?.direction === 'down' ? ArrowDownRight :
    Minus

  return (
    <div className="relative bg-[var(--color-surface)] border border-[var(--color-border)] rounded-lg p-5 lg:p-6 overflow-hidden group hover:border-[var(--color-border-hi)] transition-colors">
      {/* Decorative corner accent */}
      <div
        className="absolute top-0 right-0 w-24 h-24 rounded-full blur-3xl opacity-0 group-hover:opacity-30 transition-opacity"
        style={{ background: tintColors[tint] }}
      />

      <div className="relative">
        {/* Label row */}
        <div className="flex items-center justify-between mb-3">
          <div className={`flex items-center gap-1.5 label-eyebrow ${hint ? 'tooltip cursor-help' : ''}`}>
            {Icon && <Icon size={11} className="text-[var(--color-text-faint)]" strokeWidth={2} />}
            <span>{label}</span>
            {hint && (
              <span className="tooltip-content">
                {hint}
              </span>
            )}
          </div>
          {sparkline && sparkline.length > 0 && (
            <Sparkline data={sparkline} color={tintColors[tint]} />
          )}
        </div>

        {/* Value */}
        <div className="stat-numeral text-[40px] lg:text-[48px] text-[var(--color-text)]">
          {value}
        </div>

        {/* Trend */}
        {trend && (
          <div className={`flex items-center gap-1 mt-2 text-[11px] ${trendColor}`}>
            <TrendIcon size={12} strokeWidth={2.5} />
            <span className="font-medium tabular-nums">
              {trend.direction === 'flat' ? 'no change' : `${Math.abs(trend.pct)}%`}
            </span>
            <span className="text-[var(--color-text-faint)]">vs yesterday</span>
          </div>
        )}
      </div>
    </div>
  )
}
