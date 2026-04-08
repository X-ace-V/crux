// Lightweight formatters for numbers, dates, durations, currency.

export const fmtNumber = (n: number): string => {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M'
  if (n >= 10_000)    return (n / 1_000).toFixed(0) + 'k'
  if (n >= 1_000)     return (n / 1_000).toFixed(1) + 'k'
  return String(n)
}

export const fmtCurrency = (n: number): string => {
  if (n === 0)    return '$0.00'
  if (n < 0.001)  return '<$0.001'
  if (n < 0.01)   return '$' + n.toFixed(4)
  if (n < 1)      return '$' + n.toFixed(3)
  if (n < 100)    return '$' + n.toFixed(2)
  return '$' + Math.round(n).toLocaleString()
}

export const fmtDuration = (ms: number): string => {
  if (ms < 1)         return '<1ms'
  if (ms < 1000)      return Math.round(ms) + 'ms'
  if (ms < 60_000)    return (ms / 1000).toFixed(1) + 's'
  if (ms < 3_600_000) return Math.round(ms / 60_000) + 'm'
  return Math.round(ms / 3_600_000) + 'h'
}

export const fmtUptime = (s: number): string => {
  if (s < 60)    return s + 's'
  if (s < 3600)  return Math.round(s / 60) + 'm'
  if (s < 86400) return Math.round(s / 3600) + 'h'
  return Math.round(s / 86400) + 'd'
}

export const fmtRelative = (iso: string): string => {
  const then = new Date(iso).getTime()
  const now = Date.now()
  const diff = (now - then) / 1000
  if (diff < 5)     return 'just now'
  if (diff < 60)    return Math.round(diff) + 's ago'
  if (diff < 3600)  return Math.round(diff / 60)  + 'm ago'
  if (diff < 86400) return Math.round(diff / 3600) + 'h ago'
  if (diff < 604800) return Math.round(diff / 86400) + 'd ago'
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export const fmtDate = (iso: string): string => {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export const fmtDateTime = (iso: string): string => {
  return new Date(iso).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

export const fmtTime = (iso: string): string => {
  return new Date(iso).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** Convert provider/model strings to short, friendly names for display. */
export const friendlyModel = (m: string | null | undefined): string => {
  if (!m) return 'Unknown'
  if (m.includes('gemini'))   return m.replace('gemini-', 'Gemini ').replace('-preview', '')
  if (m.includes('claude'))   return m.replace('claude-', 'Claude ')
  if (m.includes('gpt'))      return m.replace('gpt-', 'GPT-')
  if (m.includes('deepseek')) return 'DeepSeek'
  if (m.includes('grok'))     return 'Grok'
  return m
}

/**
 * Compute % change between two numbers.
 * Returns { delta, pct, direction } where direction is 'up' | 'down' | 'flat'.
 */
export const computeTrend = (current: number, previous: number) => {
  const delta = current - previous
  const pct = previous === 0
    ? (current === 0 ? 0 : 100)
    : Math.round((delta / previous) * 100)
  const direction: 'up' | 'down' | 'flat' =
    delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat'
  return { delta, pct, direction }
}

/** Truncate a string with an ellipsis if it exceeds maxLen. */
export const truncate = (s: string, maxLen: number): string =>
  s.length > maxLen ? s.slice(0, maxLen - 1) + '…' : s
