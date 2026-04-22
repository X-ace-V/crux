// Fetch wrapper for the /admin/* API. Admin key is typed at runtime via the
// login screen and kept in sessionStorage, so it clears on tab close and is
// never baked into the bundle.

const ADMIN_KEY_STORAGE = 'crux_admin_key'
export const ADMIN_UNAUTHORIZED_EVENT = 'crux:admin-unauthorized'

export const getAdminKey = (): string | null =>
  sessionStorage.getItem(ADMIN_KEY_STORAGE)

export const setAdminKey = (key: string): void => {
  sessionStorage.setItem(ADMIN_KEY_STORAGE, key)
}

export const clearAdminKey = (): void => {
  sessionStorage.removeItem(ADMIN_KEY_STORAGE)
}

class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

const handleUnauthorized = () => {
  clearAdminKey()
  window.dispatchEvent(new CustomEvent(ADMIN_UNAUTHORIZED_EVENT))
}

const buildAuthHeader = (): Record<string, string> => {
  const key = getAdminKey()
  return key ? { Authorization: `Bearer ${key}` } : {}
}

export const api = async <T = unknown>(path: string): Promise<T> => {
  const res = await fetch(path, { headers: buildAuthHeader() })

  if (res.status === 401) {
    handleUnauthorized()
    throw new ApiError(401, 'Unauthorized')
  }

  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new ApiError(res.status, text || res.statusText)
  }
  return res.json() as Promise<T>
}

export const apiPost = async <T = unknown>(path: string, body?: unknown): Promise<T> => {
  const headers: Record<string, string> = { ...buildAuthHeader() }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
  }

  const res = await fetch(path, {
    method: 'POST',
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })

  if (res.status === 401) {
    handleUnauthorized()
    throw new ApiError(401, 'Unauthorized')
  }

  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new ApiError(res.status, text || res.statusText)
  }
  return res.json() as Promise<T>
}

// Verify a candidate key without persisting it — used by the login form.
// Returns true on 200, false on 401, throws on network/server errors so the
// caller can distinguish "wrong key" from "can't reach server".
export const verifyAdminKey = async (candidateKey: string): Promise<boolean> => {
  const res = await fetch('/admin/overview', {
    headers: { Authorization: `Bearer ${candidateKey}` },
  })
  if (res.status === 401) return false
  if (!res.ok) {
    throw new ApiError(res.status, res.statusText)
  }
  return true
}

export { ApiError }
