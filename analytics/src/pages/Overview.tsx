import { Link } from 'react-router-dom'
import { Users as UsersIcon, MessageSquare, AlertTriangle, DollarSign, ArrowRight, ChevronRight } from 'lucide-react'
import { useApi } from '../hooks/useApi'
import { PageHeader } from '../components/PageHeader'
import { StatCard } from '../components/StatCard'
import { Card } from '../components/Card'
import { AllClear, Loading, ErrorMessage } from '../components/Empty'
import { fmtNumber, fmtCurrency, fmtUptime, fmtRelative } from '../lib/format'
import type { OverviewResponse } from '../types'

export const Overview = () => {
  const { data, loading, error } = useApi<OverviewResponse>('/admin/overview', 30_000)

  return (
    <div>
      <PageHeader
        eyebrow="Today at a glance"
        title="Overview"
        subtitle="Real-time numbers refreshed every 30 seconds. Trends compare today to yesterday — green is good, red needs attention."
        action={data && (
          <div className="flex items-center gap-2 text-[10px] text-[var(--color-text-faint)]">
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--color-success)] pulse-dot" />
            <span className="tracking-widest uppercase font-mono">
              Server up {fmtUptime(data.server_uptime_s)}
            </span>
          </div>
        )}
      />

      {error && <ErrorMessage error={error} />}
      {loading && !data && <Loading />}

      {data && (
        <>
          {/* ─── Primary metrics ─── */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 lg:gap-4 mb-4 lg:mb-5">
            <div className="rise-in rise-in-1">
              <StatCard
                icon={UsersIcon}
                label="Active users"
                value={fmtNumber(data.today.dau)}
                current={data.today.dau}
                previous={data.yesterday.dau}
                sparkline={data.sparkline.map((d) => d.dau)}
                hint="Distinct users who sent at least one message today."
              />
            </div>
            <div className="rise-in rise-in-2">
              <StatCard
                icon={MessageSquare}
                label="Messages sent"
                value={fmtNumber(data.today.messages)}
                current={data.today.messages}
                previous={data.yesterday.messages}
                sparkline={data.sparkline.map((d) => d.messages)}
                hint="Total messages users typed into Crux today (not counting tool follow-ups)."
              />
            </div>
            <div className="rise-in rise-in-3">
              <StatCard
                icon={DollarSign}
                label="Spent today"
                value={fmtCurrency(data.today.cost)}
                current={data.today.cost}
                previous={data.yesterday.cost}
                sparkline={data.sparkline.map((d) => d.cost)}
                hint="Sum of API costs from every model completion today."
                tint="success"
              />
            </div>
            <div className="rise-in rise-in-4">
              <StatCard
                icon={AlertTriangle}
                label="Errors today"
                value={fmtNumber(data.today.errors)}
                current={data.today.errors}
                previous={data.yesterday.errors}
                invertTrend
                sparkline={data.sparkline.map((d) => d.errors)}
                hint="Caught exceptions, failed requests, and other backend errors. Lower is better."
                tint={data.today.errors > 0 ? 'error' : 'default'}
              />
            </div>
          </div>

          {/* ─── Secondary stats — small derived numbers ─── */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 lg:gap-4 mb-8 lg:mb-10 rise-in rise-in-5">
            <SecondaryStat
              label="New signups"
              value={fmtNumber(data.today.new_users)}
              hint="People who created an account today."
            />
            <SecondaryStat
              label="Cost per user"
              value={data.today.dau > 0 ? fmtCurrency(data.today.cost / data.today.dau) : '—'}
              hint="What it costs to serve one active user today."
            />
            <SecondaryStat
              label="Cost per message"
              value={data.today.messages > 0 ? fmtCurrency(data.today.cost / data.today.messages) : '—'}
              hint="Average API cost per user message."
            />
            <SecondaryStat
              label="Messages per user"
              value={data.today.dau > 0 ? (data.today.messages / data.today.dau).toFixed(1) : '—'}
              hint="Average messages each active user sent today."
            />
          </div>

          {/* ─── Recent errors panel ─── */}
          <Card
            title="Recent unresolved errors"
            subtitle="Things that broke recently and haven't been fixed yet"
            action={
              <Link
                to="/errors"
                className="flex items-center gap-1 text-[11px] text-[var(--color-text-dim)] hover:text-[var(--color-accent)] transition-colors"
              >
                See all
                <ArrowRight size={11} />
              </Link>
            }
          >
            {data.recent_errors.length === 0 ? (
              <AllClear message="No unresolved errors in the last 5 days. Your app is healthy." />
            ) : (
              <ul className="divide-y divide-[var(--color-divider)]">
                {data.recent_errors.map((err) => (
                  <li key={err.fingerprint}>
                    <Link
                      to={`/errors/${err.fingerprint}`}
                      className="flex items-center gap-4 px-5 lg:px-6 py-4 hover:bg-[var(--color-surface-2)] transition-colors group"
                    >
                      <div className="w-1 h-10 rounded bg-[var(--color-error)] opacity-60 group-hover:opacity-100 transition-opacity" />
                      <div className="flex-1 min-w-0">
                        <div className="text-[13px] text-[var(--color-text)] font-mono truncate">
                          {err.message}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-[var(--color-text-faint)] mt-1.5">
                          {err.route && (
                            <span className="font-mono">{err.route}</span>
                          )}
                          <span>{err.count} {err.count === 1 ? 'occurrence' : 'occurrences'}</span>
                          <span>{err.affected_users} {err.affected_users === 1 ? 'user' : 'users'}</span>
                          <span>{fmtRelative(err.last_seen)}</span>
                        </div>
                      </div>
                      <ChevronRight size={14} className="text-[var(--color-text-faint)] shrink-0 group-hover:text-[var(--color-text-dim)]" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </div>
  )
}

const SecondaryStat = ({ label, value, hint }: { label: string; value: string; hint?: string }) => (
  <div className="px-4 py-4 bg-[var(--color-bg-elev)] border border-[var(--color-border)] rounded-md">
    <div className={`label-eyebrow mb-2 ${hint ? 'tooltip cursor-help' : ''}`}>
      <span>{label}</span>
      {hint && <span className="tooltip-content">{hint}</span>}
    </div>
    <div className="font-display text-[26px] text-[var(--color-text)] leading-none tracking-tight">
      {value}
    </div>
  </div>
)
