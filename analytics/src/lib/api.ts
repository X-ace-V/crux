// Fetch wrapper for the /admin/* API. Adds the admin Bearer token from VITE_ADMIN_API_KEY.
// All requests go to /admin/* (relative). Vite proxy forwards them to the backend.

const ADMIN_KEY = import.meta.env.VITE_ADMIN_API_KEY as string

if (!ADMIN_KEY) {
  console.warn('VITE_ADMIN_API_KEY is not set in .env.development — admin requests will fail')
}

class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
    this.name = 'ApiError'
  }
}

export const api = async <T = unknown>(path: string): Promise<T> => {
  const res = await fetch(path, {
    headers: { Authorization: `Bearer ${ADMIN_KEY}` },
  })

  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new ApiError(res.status, text || res.statusText)
  }
  return res.json() as Promise<T>
}

export const apiPost = async <T = unknown>(path: string, body?: unknown): Promise<T> => {
  // Only set Content-Type when there's actually a body. Fastify rejects requests
  // that declare application/json but send zero bytes — that was the cause of the
  // resolve button bug. This shape is forward-compatible with any future
  // no-body POST endpoint.
  const headers: Record<string, string> = {
    Authorization: `Bearer ${ADMIN_KEY}`,
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
  }

  const res = await fetch(path, {
    method: 'POST',
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })

  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new ApiError(res.status, text || res.statusText)
  }
  return res.json() as Promise<T>
}

export { ApiError }
