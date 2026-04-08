// Shared TypeScript types matching the backend's /admin/* response shapes.
// Single source of truth — every page imports from here.

// ─── Event summary (added by backend's eventSummarizer.ts) ───
export interface EventSummary {
  title: string
  detail?: string
  icon: string                          // lucide icon name
  category: 'auth' | 'chat' | 'mcp' | 'system' | 'error' | 'unknown'
  source?: 'main' | 'extension'         // chat surface — undefined for system events
}

// ─── Overview ───
export interface OverviewResponse {
  today: PeriodTotals
  yesterday: PeriodTotals
  sparkline: Array<{
    day: string
    dau: number
    messages: number
    errors: number
    cost: number
  }>
  recent_errors: ErrorRow[]
  server_uptime_s: number
  generated_at: string
}

export interface PeriodTotals {
  dau: number
  new_users: number
  messages: number
  errors: number
  cost: number
}

// ─── Errors ───
export interface ErrorRow {
  fingerprint: string
  message: string
  route: string | null
  first_seen?: string
  last_seen: string
  count: number
  affected_users: number
  resolved?: boolean
}

export interface ErrorDetailResponse {
  error: ErrorRow & { stack: string | null; metadata: Record<string, unknown> }
  recent_occurrences: Array<{
    id: number
    ts: string
    user_id: string | null
    session_id: string | null
    request_id: string | null
    payload: Record<string, unknown>
  }>
}

export interface ErrorListResponse {
  errors: ErrorRow[]
  count: number
}

// ─── Users ───
export interface UserStatsResponse {
  dau_series: Array<{ day: string; dau: number }>
  signups_series: Array<{ day: string; signups: number }>
  mau: number
}

export interface TopUserRow {
  user_id: string
  messages: number
  sessions: number
  tool_calls: number
  cost_usd: number
  last_active: string
}

export interface UserActivityResponse {
  user_id: string
  events: ActivityEvent[]
  count: number
}

// ─── Activity ───
export interface ActivityEvent {
  id: number
  ts: string
  type: string
  level: 'info' | 'warn' | 'error'
  user_id?: string | null
  session_id?: string | null
  request_id?: string | null
  payload: Record<string, unknown>
  summary: EventSummary                  // injected by backend
}

export interface ActivityResponse {
  events: ActivityEvent[]
  count: number
}

// ─── Performance ───
export interface PerformanceResponse {
  hours_window: number
  by_endpoint: Array<{
    path: string
    count: number
    avg_ms: number
    p50_ms: number
    p95_ms: number
    p99_ms: number
  }>
  error_rates: Array<{
    path: string
    errors_5xx: number
    errors_4xx: number
  }>
  slowest: Array<{
    ts: string
    method: string
    path: string
    status: number
    duration_ms: number
    user_id: string | null
  }>
}

// ─── Cost ───
export interface CostResponse {
  days_window: number
  totals: {
    total_cost_usd: number
    total_messages_sent: number
    total_model_turns: number
    distinct_users: number
  }
  daily_trend: Array<{
    day: string
    cost_usd: number
    tokens_in: number
    tokens_out: number
    messages_sent: number
    model_turns: number
  }>
  by_model: Array<{
    model: string
    cost_usd: number
    model_turns: number
    tokens_in: number
    tokens_out: number
  }>
  by_user: Array<{
    user_id: string
    cost_usd: number
    messages_sent: number
    model_turns: number
  }>
  by_source: Array<{
    source: 'main' | 'extension'
    cost_usd: number
    messages_sent: number
    model_turns: number
  }>
}
