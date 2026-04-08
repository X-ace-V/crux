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
  const res = await fetch(path, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${ADMIN_KEY}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new ApiError(res.status, text || res.statusText)
  }
  return res.json() as Promise<T>
}

export { ApiError }
