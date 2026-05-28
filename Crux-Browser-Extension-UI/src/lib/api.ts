import { getLocalBaseUrl, invalidateLocalPort, HOSTED_URL } from './constants';
import { getLocalToken, refreshLocalToken } from './localToken';

type RequestTarget = 'local' | 'hosted';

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

const resolveBase = async (target: RequestTarget): Promise<string> => {
  return target === 'hosted' ? HOSTED_URL : getLocalBaseUrl();
};

const buildHeaders = async (
  target: RequestTarget,
  hasBody: boolean,
  tokenOverride?: string | null,
): Promise<Record<string, string>> => {
  const headers: Record<string, string> = {};
  if (hasBody) headers['Content-Type'] = 'application/json';
  if (target === 'local') {
    const token = tokenOverride ?? (await getLocalToken());
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  return headers;
};

async function requestJson<T>(
  target: RequestTarget,
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const base = await resolveBase(target);
  const url = `${base}${path}`;
  const hasBody = !!body;

  const doFetch = (headers: Record<string, string>) =>
    fetch(url, {
      method,
      credentials: 'include',
      headers,
      body: hasBody ? JSON.stringify(body) : undefined,
    });

  try {
    let headers = await buildHeaders(target, hasBody);
    let res = await doFetch(headers);

    // One-shot retry for local 401s — stale/missing JWT. Refreshing once is
    // enough; if the re-issued token also 401s (e.g. hosted session expired)
    // we let the error surface so the UI can boot the user back to sign-in.
    if (target === 'local' && res.status === 401) {
      const fresh = await refreshLocalToken();
      if (fresh) {
        headers = await buildHeaders(target, hasBody, fresh);
        res = await doFetch(headers);
      }
    }

    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: res.statusText }));
      const message = typeof err.message === 'string' && err.message
        ? err.message
        : typeof err.error === 'string' && err.error
          ? err.error
          : `HTTP ${res.status}`;
      const code = typeof err.error === 'string' ? err.error : undefined;
      throw new APIError(message, res.status, code, err);
    }
    return res.json();
  } catch (err) {
    if (target === 'local' && !(err instanceof APIError)) invalidateLocalPort();
    throw err;
  }
}

export async function fetchJSON<T>(method: string, path: string, body?: unknown): Promise<T> {
  return requestJson<T>('local', method, path, body);
}

export async function fetchHostedJSON<T>(method: string, path: string, body?: unknown): Promise<T> {
  return requestJson<T>('hosted', method, path, body);
}

export async function uploadFile<T>(path: string, file: File): Promise<T> {
  const base = await getLocalBaseUrl();
  const form = new FormData();
  form.append('file', file);

  const doFetch = async (token: string | null): Promise<Response> => {
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    return fetch(`${base}${path}`, {
      method: 'POST',
      credentials: 'include',
      headers,
      body: form,
    });
  };

  let token = await getLocalToken();
  let res = await doFetch(token);

  if (res.status === 401) {
    token = await refreshLocalToken();
    if (token) res = await doFetch(token);
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    const message = typeof err.message === 'string' && err.message
      ? err.message
      : typeof err.error === 'string' && err.error
        ? err.error
        : `HTTP ${res.status}`;
    const code = typeof err.error === 'string' ? err.error : undefined;
    throw new APIError(message, res.status, code, err);
  }

  return res.json();
}
