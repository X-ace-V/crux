// Fetch wrapper for the /admin/* API. The admin password is exchanged for a
// JWT via POST /admin/login; the token is held in sessionStorage so it clears
// on tab close and is never baked into the bundle.
//
// VITE_BACKEND_URL controls where requests go. If set, fetches go directly
// to that origin (visible in DevTools, requires CORS on the backend). If
// unset/empty, fetches use relative paths and rely on the Vite dev proxy.

const ADMIN_TOKEN_STORAGE = 'crux_admin_token'
export const ADMIN_UNAUTHORIZED_EVENT = 'crux:admin-unauthorized'

const BACKEND_URL = (import.meta.env.VITE_BACKEND_URL || '').replace(/\/$/, '')

const buildUrl = (path: string): string => {
  if (!BACKEND_URL) return path
  return path.startsWith('/') ? `${BACKEND_URL}${path}` : `${BACKEND_URL}/${path}`
}

const buildRequestInit = (init: RequestInit = {}): RequestInit => ({
  ...init,
  credentials: BACKEND_URL ? 'include' : init.credentials,
})

export const getAdminToken = (): string | null =>
  sessionStorage.getItem(ADMIN_TOKEN_STORAGE)

export const setAdminToken = (token: string): void => {
  sessionStorage.setItem(ADMIN_TOKEN_STORAGE, token)
}

export const clearAdminToken = (): void => {
  sessionStorage.removeItem(ADMIN_TOKEN_STORAGE)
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
  clearAdminToken()
  window.dispatchEvent(new CustomEvent(ADMIN_UNAUTHORIZED_EVENT))
}

const buildAuthHeader = (): Record<string, string> => {
  const token = getAdminToken()
  return token ? { Authorization: `Bearer ${token}` } : {}
}

export const api = async <T = unknown>(path: string): Promise<T> => {
  const res = await fetch(buildUrl(path), buildRequestInit({ headers: buildAuthHeader() }))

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

  const res = await fetch(buildUrl(path), buildRequestInit({
    method: 'POST',
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }))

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

// Exchange the admin password for a JWT. Returns the token string on success,
// null on 401 (wrong password). Throws on network/server errors so the caller
// can distinguish "wrong password" from "can't reach server".
export const loginAdmin = async (password: string): Promise<string | null> => {
  const res = await fetch(buildUrl('/admin/login'), buildRequestInit({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  }))
  if (res.status === 401) return null
  if (!res.ok) {
    throw new ApiError(res.status, res.statusText)
  }
  const data = (await res.json()) as { token?: unknown }
  if (typeof data.token !== 'string') {
    throw new ApiError(500, 'Invalid login response')
  }
  return data.token
}

export { ApiError }
