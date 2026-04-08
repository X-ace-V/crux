import { Link } from 'react-router-dom'
import { ChevronRight, Info, Puzzle, Monitor } from 'lucide-react'
import { useApi } from '../hooks/useApi'
import { PageHeader } from '../components/PageHeader'
import { Card } from '../components/Card'
import { LineChart } from '../components/LineChart'
import { UserAvatar } from '../components/UserAvatar'
import { Empty, Loading, ErrorMessage } from '../components/Empty'
import { fmtCurrency, fmtNumber, friendlyModel } from '../lib/format'
import type { CostResponse } from '../types'

export const Cost = () => {
  const { data, loading, error } = useApi<CostResponse>('/admin/cost?days=30')

  return (
    <div>
      <PageHeader
        eyebrow="Spend tracking"
        title="Cost"
        subtitle="What you're paying providers like OpenAI, Anthropic, and Google. Tracked per model and per user — last 30 days."
      />

      {error && <ErrorMessage error={error} />}
      {loading && !data && <Loading />}

      {data && (
        <>
          {/* Headline numbers */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 lg:gap-4 mb-6 lg:mb-8 rise-in">
            <BigNumber
              label="Total spent"
              value={fmtCurrency(data.totals.total_cost_usd)}
              sub="last 30 days"
              accent
            />
            <BigNumber
              label="Messages sent"
              value={fmtNumber(data.totals.total_messages_sent)}
              sub={`${data.totals.total_model_turns} model turns`}
              hint="Messages = what users typed. Turns = what we billed for (each tool call counts as a turn)."
            />
            <BigNumber
              label="Cost per message"
              value={
                data.totals.total_messages_sent > 0
                  ? fmtCurrency(data.totals.total_cost_usd / data.totals.total_messages_sent)
                  : '—'
              }
              sub="average per user message"
            />
          </div>

          {/* By surface — extension vs desktop */}
          {data.by_source.length > 0 && (
            <div className="mb-6 lg:mb-8 rise-in rise-in-2">
              <Card
                title="Spend by surface"
                subtitle="Where users are chatting from — desktop app vs browser extension"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-[var(--color-divider)]">
                  {(['main', 'extension'] as const).map((source) => {
                    const row = data.by_source.find((s) => s.source === source)
                    const cost = row?.cost_usd ?? 0
                    const messages = row?.messages_sent ?? 0
                    const turns = row?.model_turns ?? 0
                    const pct = data.totals.total_cost_usd > 0
                      ? (cost / data.totals.total_cost_usd) * 100
                      : 0
                    const Icon = source === 'extension' ? Puzzle : Monitor
                    const label = source === 'extension' ? 'Browser extension' : 'Desktop app'
                    const tint = source === 'extension'
                      ? 'var(--color-chart-3)'
                      : 'var(--color-accent)'
                    return (
                      <div key={source} className="px-5 lg:px-6 py-5">
                        <div className="flex items-center gap-2 mb-3">
                          <div
                            className="w-7 h-7 rounded-md flex items-center justify-center"
                            style={{ background: `${tint}20`, color: tint }}
                          >
                            <Icon size={14} strokeWidth={2} />
                          </div>
                          <div className="label-eyebrow">{label}</div>
                        </div>
                        <div className="font-display text-[34px] text-[var(--color-text)] tracking-tight leading-none mb-2">
                          {fmtCurrency(cost)}
                        </div>
                        <div className="h-1 w-full bg-[var(--color-surface-2)] rounded overflow-hidden mb-2">
                          <div
                            className="h-full rounded transition-all duration-700"
                            style={{ width: `${pct}%`, background: tint }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[10px] text-[var(--color-text-faint)] tabular-nums">
                          <span>{messages} messages · {turns} turns</span>
                          <span>{pct.toFixed(0)}% of total</span>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </Card>
            </div>
          )}

          {/* Daily spend chart */}
          <div className="mb-6 lg:mb-8 rise-in rise-in-3">
            <Card
              title="Daily spend"
              subtitle="Total API cost per day · last 30 days"
            >
              <div className="px-3 pt-3 pb-4">
                {data.daily_trend.length === 0 ? (
                  <Empty title="No spend recorded yet" message="Costs will show up here once users start chatting." />
                ) : (
                  <LineChart
                    data={data.daily_trend}
                    xKey="day"
                    yKey="cost_usd"
                    color="var(--color-success)"
                    yFormatter={(v) => fmtCurrency(v)}
                  />
                )}
              </div>
            </Card>
          </div>

          {/* Model & user breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 rise-in rise-in-3">
            {/* By model */}
            <Card title="Spend by model" subtitle="Which AI models are eating your budget">
              {data.by_model.length === 0 ? (
                <Empty title="No model data" />
              ) : (
                <ul className="divide-y divide-[var(--color-divider)]">
                  {data.by_model.map((row) => {
                    const pct = data.totals.total_cost_usd > 0
                      ? (row.cost_usd / data.totals.total_cost_usd) * 100
                      : 0
                    return (
                      <li key={row.model} className="px-5 lg:px-6 py-4">
                        <div className="flex items-baseline justify-between gap-3 mb-2">
                          <span className="text-[13px] text-[var(--color-text)] font-medium truncate min-w-0">
                            {friendlyModel(row.model)}
                          </span>
                          <span className="font-display text-[18px] text-[var(--color-text)] tabular-nums shrink-0">
                            {fmtCurrency(row.cost_usd)}
                          </span>
                        </div>
                        <div className="h-1 w-full bg-[var(--color-surface-2)] rounded overflow-hidden mb-2">
                          <div
                            className="h-full bg-[var(--color-accent)] rounded transition-all duration-700"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[10px] text-[var(--color-text-faint)] tabular-nums">
                          <span>
                            {fmtNumber(row.tokens_in)} in · {fmtNumber(row.tokens_out)} out
                          </span>
                          <span>{row.model_turns} turns · {pct.toFixed(0)}% of total</span>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </Card>

            {/* By user */}
            <Card title="Top spenders" subtitle="Which users cost the most">
              {data.by_user.length === 0 ? (
                <Empty title="No user spend yet" />
              ) : (
                <ul className="divide-y divide-[var(--color-divider)]">
                  {data.by_user.map((row) => (
                    <li key={row.user_id}>
                      <Link
                        to={`/users/${row.user_id}`}
                        className="flex items-center gap-3 px-5 lg:px-6 py-3.5 hover:bg-[var(--color-surface-2)] transition-colors group"
                      >
                        <UserAvatar id={row.user_id} size={32} />
                        <div className="flex-1 min-w-0">
                          <div className="font-mono text-[11px] text-[var(--color-text)] truncate">
                            {row.user_id}
                          </div>
                          <div className="text-[10px] text-[var(--color-text-faint)] mt-0.5">
                            {row.messages_sent} messages · {row.model_turns} turns
                          </div>
                        </div>
                        <div className="font-display text-[18px] text-[var(--color-text)] tabular-nums shrink-0">
                          {fmtCurrency(row.cost_usd)}
                        </div>
                        <ChevronRight size={13} className="text-[var(--color-text-faint)] shrink-0 group-hover:text-[var(--color-text-dim)]" />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  )
}

interface BigNumberProps {
  label: string
  value: string
  sub?: string
  hint?: string
  accent?: boolean
}

const BigNumber = ({ label, value, sub, hint, accent }: BigNumberProps) => (
  <div className={`relative px-5 lg:px-6 py-5 lg:py-6 bg-[var(--color-surface)] border rounded-lg overflow-hidden ${
    accent ? 'border-[var(--color-accent)]/30' : 'border-[var(--color-border)]'
  }`}>
    {accent && (
      <div className="absolute top-0 right-0 w-32 h-32 rounded-full blur-3xl opacity-10 bg-[var(--color-accent)]" />
    )}
    <div className="relative">
      <div className={`label-eyebrow mb-3 flex items-center gap-1.5 ${hint ? 'tooltip cursor-help' : ''}`}>
        {label}
        {hint && <Info size={10} className="text-[var(--color-text-faint)]" />}
        {hint && <span className="tooltip-content">{hint}</span>}
      </div>
      <div className={`stat-numeral text-[36px] lg:text-[44px] ${accent ? 'text-[var(--color-accent)]' : 'text-[var(--color-text)]'}`}>
        {value}
      </div>
      {sub && (
        <div className="text-[11px] text-[var(--color-text-faint)] mt-2">{sub}</div>
      )}
    </div>
  </div>
)
