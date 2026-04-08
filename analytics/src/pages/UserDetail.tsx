import { useParams, Link } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { useApi } from '../hooks/useApi'
import { PageHeader } from '../components/PageHeader'
import { Card } from '../components/Card'
import { Loading, ErrorMessage, Empty } from '../components/Empty'
import { UserAvatar } from '../components/UserAvatar'
import { CopyButton } from '../components/CopyButton'
import { EventRow } from '../components/EventRow'
import type { UserActivityResponse } from '../types'

export const UserDetail = () => {
  const { id } = useParams()
  const { data, loading, error } = useApi<UserActivityResponse>(`/admin/users/${id}/activity?limit=200`)

  // Compute simple aggregates from the activity stream
  const messageCount = data?.events.filter((e) => e.type === 'chat.sent').length ?? 0
  const totalCost = data?.events.reduce((sum, e) => {
    if (e.type === 'chat.completed') return sum + ((e.payload?.cost_usd as number) || 0)
    return sum
  }, 0) ?? 0

  return (
    <div>
      <Link
        to="/users"
        className="inline-flex items-center gap-1.5 text-[12px] text-[var(--color-text-dim)] hover:text-[var(--color-text)] mb-6 transition-colors"
      >
        <ArrowLeft size={13} />
        All users
      </Link>

      {error && <ErrorMessage error={error} />}
      {loading && !data && <Loading />}

      {data && (
        <>
          {/* Header — avatar + ID + copy + summary stats */}
          <div className="rise-in mb-8 lg:mb-10">
            <div className="flex items-start gap-4 lg:gap-6">
              {id && <UserAvatar id={id} size={64} />}
              <div className="flex-1 min-w-0">
                <div className="label-eyebrow mb-2">User profile</div>
                <h1 className="font-display text-[32px] lg:text-[40px] italic text-[var(--color-text)] leading-tight tracking-tight">
                  {id?.slice(0, 6)}…
                </h1>
                <div className="flex items-center gap-2 mt-2 flex-wrap">
                  <span className="text-[11px] font-mono text-[var(--color-text-dim)] break-all">{id}</span>
                  {id && <CopyButton value={id} label="Copy ID" />}
                </div>
              </div>
            </div>

            {/* Quick stats row */}
            <div className="grid grid-cols-3 gap-3 mt-6">
              <QuickStat label="Total events" value={data.count.toString()} />
              <QuickStat label="Messages sent" value={messageCount.toString()} />
              <QuickStat label="Total spent" value={totalCost > 0 ? `$${totalCost.toFixed(3)}` : '—'} />
            </div>
          </div>

          {/* Timeline */}
          <div className="rise-in rise-in-2">
            <Card
              title="Activity timeline"
              subtitle="Most recent first · click any event to see its raw payload"
            >
              {data.events.length === 0 ? (
                <Empty title="No activity recorded" message="This user hasn't generated any tracked events yet." />
              ) : (
                <ul className="divide-y divide-[var(--color-divider)]">
                  {data.events.map((ev) => (
                    <EventRow key={ev.id} event={ev} hideUser />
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

const QuickStat = ({ label, value }: { label: string; value: string }) => (
  <div className="px-4 py-3 bg-[var(--color-bg-elev)] border border-[var(--color-border)] rounded-md">
    <div className="label-eyebrow mb-1.5">{label}</div>
    <div className="font-display text-[22px] text-[var(--color-text)] leading-none">{value}</div>
  </div>
)
