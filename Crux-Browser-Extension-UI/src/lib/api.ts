import { getLocalBaseUrl, invalidateLocalPort } from './constants';
import { getLocalToken, clearLocalToken } from './localToken';

export class APIError extends Error {
  status: number;
  code?: string;
  details?: unknown;

  constructor(message: string, status: number, code?: string, details?: unknown) {
    super(message);
    this.name = 'APIError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const authHeaders = (token: string | null): Record<string, string> =>
  token ? { Authorization: `Bearer ${token}` } : {};

const toAPIError = async (res: Response, sentToken: string | null): Promise<APIError> => {
  const err = await res.json().catch(() => ({ error: res.statusText }));
  const message = typeof err.message === 'string' && err.message
    ? err.message
    : typeof err.error === 'string' && err.error
      ? err.error
      : `HTTP ${res.status}`;
  const code = typeof err.error === 'string' ? err.error : undefined;
  // 401 = the token was revoked in the desktop app: drop it so the UI asks to reconnect.
  if (res.status === 401 && sentToken) await clearLocalToken(sentToken);
  return new APIError(message, res.status, code, err);
};

export async function fetchJSON<T>(method: string, path: string, body?: unknown): Promise<T> {
  try {
    const token = await getLocalToken();
    const headers = authHeaders(token);
    if (body) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${await getLocalBaseUrl()}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw await toAPIError(res, token);
    return res.json();
  } catch (err) {
    if (!(err instanceof APIError)) invalidateLocalPort();
    throw err;
  }
}

export async function uploadFile<T>(path: string, file: File): Promise<T> {
  const form = new FormData();
  form.append('file', file);
  const token = await getLocalToken();
  const res = await fetch(`${await getLocalBaseUrl()}${path}`, {
    method: 'POST',
    headers: authHeaders(token),
    body: form,
  });
  if (!res.ok) throw await toAPIError(res, token);
  return res.json();
}
