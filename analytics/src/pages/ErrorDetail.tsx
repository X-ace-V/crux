import { useState } from 'react'
import { useParams, Link } from 'react-router-dom'
import { ArrowLeft, Check, AlertOctagon, Loader2 } from 'lucide-react'
import { useApi } from '../hooks/useApi'
import { apiPost } from '../lib/api'
import { PageHeader } from '../components/PageHeader'
import { Card } from '../components/Card'
import { Loading, ErrorMessage, Empty } from '../components/Empty'
import { UserAvatar } from '../components/UserAvatar'
import { fmtDateTime, fmtRelative } from '../lib/format'
import type { ErrorDetailResponse } from '../types'

export const ErrorDetail = () => {
  const { fingerprint } = useParams()
  const { data, loading, error, refetch } = useApi<ErrorDetailResponse>(`/admin/errors/${fingerprint}`)

  // Tracks the in-flight resolve request so we can disable the button and
  // show a spinner. `failed` flips back to false on retry so the user can
  // re-attempt without refreshing the page.
  const [resolving, setResolving] = useState(false)
  const [resolveError, setResolveError] = useState<string | null>(null)

  const handleResolve = async () => {
    setResolving(true)
    setResolveError(null)
    try {
      await apiPost(`/admin/errors/${fingerprint}/resolve`)
      refetch()
    } catch (err) {
      setResolveError(err instanceof Error ? err.message : 'Failed to resolve')
    } finally {
      setResolving(false)
    }
  }

  return (
    <div>
      <Link
        to="/errors"
        className="inline-flex items-center gap-1.5 text-[12px] text-[var(--color-text-dim)] hover:text-[var(--color-text)] mb-6 transition-colors"
      >
        <ArrowLeft size={13} />
        All errors
      </Link>

      {error && <ErrorMessage error={error} />}
      {loading && !data && <Loading />}

      {data && (
        <>
          <PageHeader
            eyebrow={`Error · ${fingerprint?.slice(0, 12)}`}
            title="Stack Trace"
            subtitle="Full diagnostic information for this error group."
            action={
              !data.error.resolved ? (
                <div className="flex flex-col items-end gap-1.5">
                  <button
                    type="button"
                    onClick={handleResolve}
                    disabled={resolving}
                    className="
                      inline-flex items-center gap-2 px-4 py-2 text-[12px] font-medium rounded-md
                      bg-[var(--color-success)] text-[var(--color-bg)]
                      shadow-[0_1px_0_rgba(255,255,255,0.15)_inset,0_4px_12px_rgba(110,231,183,0.18)]
                      cursor-pointer select-none
                      transition-all duration-150
                      hover:bg-[#7ef0c2] hover:-translate-y-px hover:shadow-[0_1px_0_rgba(255,255,255,0.18)_inset,0_6px_18px_rgba(110,231,183,0.30)]
                      active:translate-y-0 active:bg-[#5fd1a3] active:shadow-[0_1px_0_rgba(0,0,0,0.10)_inset]
                      disabled:cursor-wait disabled:opacity-80 disabled:translate-y-0 disabled:hover:bg-[var(--color-success)] disabled:hover:translate-y-0
                      focus:outline-none focus:ring-2 focus:ring-[var(--color-success)]/40 focus:ring-offset-2 focus:ring-offset-[var(--color-bg)]
                    "
                  >
                    {resolving ? (
                      <>
                        <Loader2 size={14} strokeWidth={2.5} className="animate-spin" />
                        Marking…
                      </>
                    ) : (
                      <>
                        <Check size={14} strokeWidth={2.5} />
                        Mark resolved
                      </>
                    )}
                  </button>
                  {resolveError && (
                    <span className="text-[10px] text-[var(--color-error)] font-mono">
                      {resolveError}
                    </span>
                  )}
                </div>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] rounded-md bg-[var(--color-success-soft)] text-[var(--color-success)] border border-[var(--color-success)]/20">
                  <Check size={11} strokeWidth={2.5} />
                  Resolved
                </span>
              )
            }
          />

          <div className="rise-in space-y-4">
            <Card>
              <div className="px-5 lg:px-6 py-5 flex items-start gap-4">
                <div className="w-10 h-10 rounded-md bg-[var(--color-error-soft)] border border-[var(--color-error)]/20 flex items-center justify-center shrink-0">
                  <AlertOctagon size={17} className="text-[var(--color-error)]" strokeWidth={1.75} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="label-eyebrow mb-2">Error message</div>
                  <div className="font-mono text-[13px] text-[var(--color-text)] break-all leading-relaxed">
                    {data.error.message}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 border-t border-[var(--color-divider)]">
                <DetailStat label="Occurrences" value={data.error.count} />
                <DetailStat label="Affected users" value={data.error.affected_users} />
                <DetailStat label="First seen" value={data.error.first_seen ? fmtDateTime(data.error.first_seen) : '—'} />
                <DetailStat label="Last seen" value={fmtDateTime(data.error.last_seen)} />
              </div>

              {data.error.route && (
                <div className="px-5 lg:px-6 py-3 border-t border-[var(--color-divider)] text-[11px] flex items-center gap-2">
                  <span className="label-eyebrow">Route</span>
                  <span className="text-[var(--color-text)] font-mono">{data.error.route}</span>
                </div>
              )}
            </Card>

            {data.error.stack && (
              <Card title="Stack trace">
                <pre className="px-5 lg:px-6 py-4 text-[11px] font-mono text-[var(--color-text-2)] overflow-x-auto whitespace-pre leading-relaxed">
                  {data.error.stack}
                </pre>
              </Card>
            )}

            <Card title="Recent occurrences" subtitle={`${data.recent_occurrences.length} most recent triggers of this error`}>
              {data.recent_occurrences.length === 0 ? (
                <Empty title="No occurrence records" message="The error was logged but its individual events were not retained." />
              ) : (
                <ul className="divide-y divide-[var(--color-divider)]">
                  {data.recent_occurrences.map((occ) => (
                    <li key={occ.id} className="px-5 lg:px-6 py-3 flex items-center gap-4">
                      {occ.user_id ? (
                        <UserAvatar id={occ.user_id} size={26} />
                      ) : (
                        <div className="w-[26px] h-[26px] rounded-full bg-[var(--color-surface-hi)]" />
                      )}
                      <div className="flex-1 min-w-0">
                        <div className="text-[12px] text-[var(--color-text)]">
                          {fmtDateTime(occ.ts)}
                        </div>
                        {occ.user_id && (
                          <Link
                            to={`/users/${occ.user_id}`}
                            className="text-[10px] text-[var(--color-text-faint)] font-mono hover:text-[var(--color-accent)] truncate block max-w-[400px]"
                          >
                            {occ.user_id}
                          </Link>
                        )}
                      </div>
                      <span className="text-[10px] text-[var(--color-text-faint)] tabular-nums shrink-0">
                        {fmtRelative(occ.ts)}
                      </span>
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

const DetailStat = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <div className="px-5 lg:px-6 py-4 border-r border-[var(--color-divider)] last:border-r-0 [&:nth-child(2)]:border-r-0 lg:[&:nth-child(2)]:border-r">
    <div className="label-eyebrow mb-1.5">{label}</div>
    <div className="text-[14px] text-[var(--color-text)] font-medium">{value}</div>
  </div>
)
