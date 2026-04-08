import { useEffect, useState } from 'react'
import { api } from '../lib/api'

interface UseApiResult<T> {
  data: T | null
  loading: boolean
  error: Error | null
  refetch: () => void
}

/**
 * Lightweight data fetching hook. Refetches when `path` changes.
 * Optional refresh interval (ms) for auto-polling — used by Overview page.
 */
export function useApi<T>(path: string, refreshMs?: number): UseApiResult<T> {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<Error | null>(null)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)

    api<T>(path)
      .then((res) => {
        if (!cancelled) {
          setData(res)
          setLoading(false)
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err : new Error(String(err)))
          setLoading(false)
        }
      })

    return () => { cancelled = true }
  }, [path, tick])

  useEffect(() => {
    if (!refreshMs) return
    const interval = setInterval(() => setTick((t) => t + 1), refreshMs)
    return () => clearInterval(interval)
  }, [refreshMs])

  return { data, loading, error, refetch: () => setTick((t) => t + 1) }
}
