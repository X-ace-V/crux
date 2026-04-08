import { useState } from 'react'
import { Search, RefreshCw, Puzzle, Monitor, Layers } from 'lucide-react'
import { useApi } from '../hooks/useApi'
import { PageHeader } from '../components/PageHeader'
import { Card } from '../components/Card'
import { Empty, Loading, ErrorMessage } from '../components/Empty'
import { EventRow } from '../components/EventRow'
import type { ActivityResponse } from '../types'

type SourceFilter = '' | 'main' | 'extension'

export const Activity = () => {
  const [type, setType] = useState('')
  const [level, setLevel] = useState<'' | 'info' | 'warn' | 'error'>('')
  const [source, setSource] = useState<SourceFilter>('')

  const params = new URLSearchParams()
  if (type)   params.set('type', type)
  if (level)  params.set('level', level)
  if (source) params.set('source', source)
  params.set('limit', '200')

  const { data, loading, error, refetch } = useApi<ActivityResponse>(`/admin/activity?${params.toString()}`, 15_000)

  return (
    <div>
      <PageHeader
        eyebrow="Live feed"
        title="Activity"
        subtitle="Everything happening in Crux right now. Auto-refreshes every 15 seconds. Click any event to see its raw data."
        action={
          <button
            onClick={refetch}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] rounded-md border border-[var(--color-border)] text-[var(--color-text-dim)] hover:text-[var(--color-text)] hover:border-[var(--color-border-hi)] hover:bg-[var(--color-surface)] transition-colors"
          >
            <RefreshCw size={12} />
            Refresh
          </button>
        }
      />

      {/* Source pills */}
      <div className="rise-in mb-3 flex flex-wrap gap-1.5">
        <SourcePill icon={Layers}  label="All surfaces" active={source === ''}          onClick={() => setSource('')} />
        <SourcePill icon={Monitor} label="Desktop app"  active={source === 'main'}      onClick={() => setSource('main')} />
        <SourcePill icon={Puzzle}  label="Browser ext"  active={source === 'extension'} onClick={() => setSource('extension')} />
      </div>

      {/* Filters */}
      <div className="rise-in flex flex-col sm:flex-row gap-2 mb-4">
        <div className="relative flex-1">
          <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--color-text-faint)] pointer-events-none" />
          <input
            type="text"
            placeholder="Filter by event type (e.g. chat.sent, user.signed_in)"
            value={type}
            onChange={(e) => setType(e.target.value)}
            className="w-full pl-9 pr-3 py-2 text-[12px] bg-[var(--color-surface)] border border-[var(--color-border)] rounded-md text-[var(--color-text)] placeholder:text-[var(--color-text-faint)] font-mono focus:outline-none focus:border-[var(--color-accent)] transition-colors"
          />
        </div>
        <select
          value={level}
          onChange={(e) => setLevel(e.target.value as '' | 'info' | 'warn' | 'error')}
          className="px-3 py-2 text-[12px] bg-[var(--color-surface)] border border-[var(--color-border)] rounded-md text-[var(--color-text)] focus:outline-none focus:border-[var(--color-accent)] transition-colors min-w-[120px]"
        >
          <option value="">All levels</option>
          <option value="info">Info only</option>
          <option value="warn">Warnings</option>
          <option value="error">Errors only</option>
        </select>
      </div>

      {error && <ErrorMessage error={error} />}

      <div className="rise-in rise-in-2">
        <Card>
          {loading && !data && <Loading />}
          {data && data.events.length === 0 && (
            <Empty title="No matching events" message="Try clearing the filter, or wait for new events to roll in." />
          )}
          {data && data.events.length > 0 && (
            <ul className="divide-y divide-[var(--color-divider)]">
              {data.events.map((ev) => (
                <EventRow key={ev.id} event={ev} />
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  )
}

interface SourcePillProps {
  icon: typeof Puzzle
  label: string
  active: boolean
  onClick: () => void
}

const SourcePill = ({ icon: Icon, label, active, onClick }: SourcePillProps) => (
  <button
    onClick={onClick}
    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[11px] font-medium border transition-colors ${
      active
        ? 'bg-[var(--color-surface-hi)] border-[var(--color-accent)]/40 text-[var(--color-accent)]'
        : 'bg-[var(--color-surface)] border-[var(--color-border)] text-[var(--color-text-dim)] hover:text-[var(--color-text)] hover:border-[var(--color-border-hi)]'
    }`}
  >
    <Icon size={12} strokeWidth={2} />
    {label}
  </button>
)
