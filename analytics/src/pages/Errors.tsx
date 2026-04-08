import { Link } from 'react-router-dom'
import { useState } from 'react'
import { ChevronRight, AlertOctagon } from 'lucide-react'
import { useApi } from '../hooks/useApi'
import { PageHeader } from '../components/PageHeader'
import { Card } from '../components/Card'
import { AllClear, Loading, ErrorMessage } from '../components/Empty'
import { fmtRelative } from '../lib/format'
import type { ErrorListResponse } from '../types'

type Filter = 'open' | 'resolved' | 'all'

export const Errors = () => {
  const [filter, setFilter] = useState<Filter>('open')
  const { data, loading, error } = useApi<ErrorListResponse>(`/admin/errors?status=${filter}&limit=100`)

  return (
    <div>
      <PageHeader
        eyebrow="Diagnostics"
        title="Errors"
        subtitle="Every exception thrown by the backend, deduplicated and grouped. Click any error to see its stack trace and recent occurrences."
        action={
          <FilterTabs value={filter} onChange={setFilter} />
        }
      />

      {error && <ErrorMessage error={error} />}

      <div className="rise-in">
        <Card>
          {loading && !data && <Loading />}
          {data && data.errors.length === 0 && (
            <AllClear message={
              filter === 'open' ? "No unresolved errors. Your app is healthy."
              : filter === 'resolved' ? "Nothing in this view yet."
              : "No errors recorded — clean slate."
            } />
          )}
          {data && data.errors.length > 0 && (
            <ul className="divide-y divide-[var(--color-divider)]">
              {data.errors.map((err) => (
                <li key={err.fingerprint}>
                  <Link
                    to={`/errors/${err.fingerprint}`}
                    className="flex items-center gap-4 px-5 lg:px-6 py-4 hover:bg-[var(--color-surface-2)] transition-colors group"
                  >
                    <div className="w-9 h-9 rounded-md bg-[var(--color-error-soft)] border border-[var(--color-error)]/20 flex items-center justify-center shrink-0">
                      <AlertOctagon size={15} className="text-[var(--color-error)]" strokeWidth={1.75} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[13px] text-[var(--color-text)] font-mono break-all">
                          {err.message}
                        </span>
                        {err.resolved && (
                          <span className="text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-[var(--color-success-soft)] text-[var(--color-success)] border border-[var(--color-success)]/20">
                            Resolved
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-[var(--color-text-faint)] mt-1.5">
                        {err.route && <span className="font-mono">{err.route}</span>}
                        <span>{err.count}× occurrences</span>
                        <span>{err.affected_users} {err.affected_users === 1 ? 'user' : 'users'} affected</span>
                        <span>last seen {fmtRelative(err.last_seen)}</span>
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

interface FilterTabsProps {
  value: Filter
  onChange: (v: Filter) => void
}

const FilterTabs = ({ value, onChange }: FilterTabsProps) => {
  const tabs: Array<{ value: Filter; label: string }> = [
    { value: 'open',     label: 'Open' },
    { value: 'resolved', label: 'Resolved' },
    { value: 'all',      label: 'All' },
  ]
  return (
    <div className="inline-flex bg-[var(--color-surface)] border border-[var(--color-border)] rounded-md p-1">
      {tabs.map((tab) => (
        <button
          key={tab.value}
          onClick={() => onChange(tab.value)}
          className={`px-3 py-1.5 text-[11px] rounded transition-colors ${
            value === tab.value
              ? 'bg-[var(--color-surface-hi)] text-[var(--color-text)]'
              : 'text-[var(--color-text-dim)] hover:text-[var(--color-text)]'
          }`}
        >
          {tab.label}
        </button>
      ))}
    </div>
  )
}
