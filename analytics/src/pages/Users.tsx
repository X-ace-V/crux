import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { useApi } from '../hooks/useApi'
import { PageHeader } from '../components/PageHeader'
import { Card } from '../components/Card'
import { LineChart } from '../components/LineChart'
import { BarChart } from '../components/BarChart'
import { UserAvatar } from '../components/UserAvatar'
import { Empty, Loading, ErrorMessage } from '../components/Empty'
import { fmtNumber, fmtCurrency, fmtRelative } from '../lib/format'
import type { UserStatsResponse, TopUserRow } from '../types'

interface TopUsersResponse {
  users: TopUserRow[]
  count: number
}

export const Users = () => {
  const stats = useApi<UserStatsResponse>('/admin/users/stats')
  const top = useApi<TopUsersResponse>('/admin/users?limit=20&days=30')

  return (
    <div>
      <PageHeader
        eyebrow="Audience"
        title="Users"
        subtitle="Who's using Crux, how often, and how much they spend. Click any user for their full activity history."
      />

      {(stats.error || top.error) && (
        <ErrorMessage error={stats.error || top.error || ''} />
      )}

      {/* Headline numbers */}
      <div className="grid grid-cols-3 gap-3 lg:gap-4 mb-6 lg:mb-8 rise-in">
        <BigStat
          label="Active users"
          value={stats.data ? fmtNumber(stats.data.mau) : '—'}
          hint="Distinct users who sent at least one message in the last 30 days"
        />
        <BigStat
          label="Messages 30d"
          value={stats.data ? fmtNumber(stats.data.total_messages) : '—'}
          hint="Total user messages sent in the last 30 days"
        />
        <BigStat
          label="Avg msgs/user"
          value={
            stats.data && stats.data.mau > 0
              ? (stats.data.total_messages / stats.data.mau).toFixed(1)
              : '—'
          }
          hint="Total 30-day messages divided by active users"
        />
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 lg:gap-4 mb-6 lg:mb-8 rise-in rise-in-2">
        <Card title="Daily active users" subtitle="Distinct users per day · last 30 days">
          <div className="px-3 pt-3 pb-4">
            {stats.loading && !stats.data && <Loading />}
            {stats.data && stats.data.dau_series.length === 0 && <Empty title="Not enough data yet" message="Daily active users will show up here as people use the app." />}
            {stats.data && stats.data.dau_series.length > 0 && (
              <LineChart data={stats.data.dau_series} xKey="day" yKey="dau" />
            )}
          </div>
        </Card>

        <Card title="New signups per day" subtitle="People who created an account · last 30 days">
          <div className="px-3 pt-3 pb-4">
            {stats.loading && !stats.data && <Loading />}
            {stats.data && stats.data.signups_series.length === 0 && <Empty title="No signups yet" message="New user registrations will appear here." />}
            {stats.data && stats.data.signups_series.length > 0 && (
              <BarChart data={stats.data.signups_series} xKey="day" yKey="signups" color="var(--color-success)" />
            )}
          </div>
        </Card>
      </div>

      {/* Top users */}
      <div className="rise-in rise-in-3">
        <Card title="Top users" subtitle="Top 20 users sorted by messages sent · last 30 days">
          {top.loading && !top.data && <Loading />}
          {top.data && top.data.users.length === 0 && <Empty title="No active users yet" />}
          {top.data && top.data.users.length > 0 && (
            <ul className="divide-y divide-[var(--color-divider)]">
              {top.data.users.map((u) => (
                <li key={u.user_id}>
                  <Link
                    to={`/users/${u.user_id}`}
                    className="flex items-center gap-4 px-5 lg:px-6 py-4 hover:bg-[var(--color-surface-2)] transition-colors group"
                  >
                    <UserAvatar id={u.user_id} size={36} />
                    <div className="flex-1 min-w-0">
                      <div className="font-mono text-[12px] text-[var(--color-text)] truncate">
                        {u.user_id}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-[var(--color-text-faint)] mt-1">
                        <span><span className="text-[var(--color-text-2)] font-medium">{u.messages}</span> messages</span>
                        <span><span className="text-[var(--color-text-2)] font-medium">{u.sessions}</span> sessions</span>
                        {u.tool_calls > 0 && <span><span className="text-[var(--color-text-2)] font-medium">{u.tool_calls}</span> tools</span>}
                        <span>active {fmtRelative(u.last_active)}</span>
                      </div>
                    </div>
                    <div className="text-right shrink-0 hidden sm:block">
                      <div className="font-display text-[20px] text-[var(--color-text)] leading-none">
                        {fmtCurrency(u.cost_usd)}
                      </div>
                      <div className="text-[9px] uppercase tracking-wider text-[var(--color-text-faint)] mt-1">
                        spent
                      </div>
                    </div>
                    <ChevronRight size={14} className="text-[var(--color-text-faint)] shrink-0 group-hover:text-[var(--color-text-dim)]" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  )
}

const BigStat = ({ label, value, hint }: { label: string; value: string; hint?: string }) => (
  <div className="px-4 lg:px-6 py-5 lg:py-6 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-lg">
    <div className={`label-eyebrow mb-3 ${hint ? 'tooltip cursor-help' : ''}`}>
      {label}
      {hint && <span className="tooltip-content">{hint}</span>}
    </div>
    <div className="font-display text-[32px] lg:text-[40px] text-[var(--color-text)] leading-none tracking-tight">
      {value}
    </div>
  </div>
)
