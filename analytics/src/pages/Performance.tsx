import { useApi } from '../hooks/useApi'
import { PageHeader } from '../components/PageHeader'
import { Card } from '../components/Card'
import { Empty, Loading, ErrorMessage } from '../components/Empty'
import { fmtDuration, fmtRelative } from '../lib/format'
import type { PerformanceResponse } from '../types'

const latencyColor = (ms: number): string => {
  if (ms < 100)  return 'text-[var(--color-success)]'
  if (ms < 1000) return 'text-[var(--color-warn)]'
  return 'text-[var(--color-error)]'
}

const methodColor = (method: string): string => {
  if (method === 'GET')    return 'text-[var(--color-success)]'
  if (method === 'POST')   return 'text-[var(--color-accent)]'
  if (method === 'PUT')    return 'text-[var(--color-warn)]'
  if (method === 'DELETE') return 'text-[var(--color-error)]'
  return 'text-[var(--color-text-dim)]'
}

const statusColor = (status: number): string => {
  if (status >= 500) return 'text-[var(--color-error)]'
  if (status >= 400) return 'text-[var(--color-warn)]'
  if (status >= 300) return 'text-[var(--color-text-dim)]'
  return 'text-[var(--color-success)]'
}

export const Performance = () => {
  const { data, loading, error } = useApi<PerformanceResponse>('/admin/performance?hours=24')

  return (
    <div>
      <PageHeader
        eyebrow="Backend health"
        title="Performance"
        subtitle="How fast each API endpoint responds and which ones are throwing errors. Last 24 hours."
      />

      {error && <ErrorMessage error={error} />}
      {loading && !data && <Loading />}

      {data && (
        <div className="space-y-4 rise-in">
          {/* By endpoint */}
          <Card title="Response time by endpoint" subtitle="Sorted by sampled request count · green <100ms · yellow <1s · red ≥1s">
            {data.by_endpoint.length === 0 ? (
              <Empty title="No requests recorded" message="The dashboard tracks HTTP requests automatically — wait for real traffic." />
            ) : (
              <ul className="divide-y divide-[var(--color-divider)]">
                {data.by_endpoint.map((row) => (
                  <li key={row.path} className="px-5 lg:px-6 py-3.5">
                    <div className="flex items-center justify-between gap-4">
                      <span className="font-mono text-[12px] text-[var(--color-text)] truncate min-w-0 flex-1">
                        {row.path}
                      </span>
                      <span className="text-[10px] text-[var(--color-text-faint)] tabular-nums shrink-0">
                        {row.count}× sampled
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-3 mt-2">
                      <Latency label="avg"  ms={row.avg_ms} />
                      <Latency label="p50"  ms={row.p50_ms} />
                      <Latency label="p95"  ms={row.p95_ms} />
                      <Latency label="p99"  ms={row.p99_ms} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {/* Two-column: errors + slowest */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card title="Endpoints with errors" subtitle="HTTP 4xx and 5xx responses">
              {data.error_rates.length === 0 ? (
                <Empty title="No errors" message="All endpoints returning 2xx and 3xx." tone="success" />
              ) : (
                <ul className="divide-y divide-[var(--color-divider)]">
                  {data.error_rates.map((row) => (
                    <li key={row.path} className="px-5 lg:px-6 py-3 flex items-center justify-between gap-3">
                      <span className="font-mono text-[12px] text-[var(--color-text)] truncate flex-1 min-w-0">
                        {row.path}
                      </span>
                      <div className="flex gap-3 text-[10px] tabular-nums shrink-0">
                        {row.errors_5xx > 0 && (
                          <span className="text-[var(--color-error)]">
                            {row.errors_5xx}× 5xx
                          </span>
                        )}
                        {row.errors_4xx > 0 && (
                          <span className="text-[var(--color-warn)]">
                            {row.errors_4xx}× 4xx
                          </span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card title="Slowest requests" subtitle="Top 10 longest response times in 24h">
              {data.slowest.length === 0 ? (
                <Empty title="No slow requests" message="Everything's fast." tone="success" />
              ) : (
                <ul className="divide-y divide-[var(--color-divider)]">
                  {data.slowest.map((req, i) => (
                    <li key={i} className="px-5 lg:px-6 py-3">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <span className={`text-[10px] font-mono font-semibold uppercase tracking-wider shrink-0 ${methodColor(req.method)}`}>
                            {req.method}
                          </span>
                          <span className="font-mono text-[12px] text-[var(--color-text)] truncate">
                            {req.path}
                          </span>
                        </div>
                        <span className={`text-[12px] font-medium tabular-nums shrink-0 ${latencyColor(req.duration_ms)}`}>
                          {fmtDuration(req.duration_ms)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 mt-1 text-[10px] text-[var(--color-text-faint)]">
                        <span>{fmtRelative(req.ts)}</span>
                        <span>·</span>
                        <span className={statusColor(req.status)}>HTTP {req.status}</span>
                        {req.user_id && (
                          <>
                            <span>·</span>
                            <span className="font-mono truncate">{req.user_id.slice(0, 12)}…</span>
                          </>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </div>
      )}
    </div>
  )
}

const Latency = ({ label, ms }: { label: string; ms: number }) => (
  <div className="flex items-baseline gap-1.5">
    <span className="text-[9px] text-[var(--color-text-faint)] uppercase tracking-wider">{label}</span>
    <span className={`text-[12px] font-medium tabular-nums ${latencyColor(ms)}`}>{fmtDuration(ms)}</span>
  </div>
)
