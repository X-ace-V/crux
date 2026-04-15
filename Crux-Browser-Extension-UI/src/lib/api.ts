import { getLocalBaseUrl, invalidateLocalPort, HOSTED_URL } from './constants';

type RequestTarget = 'local' | 'hosted';

const resolveBase = async (target: RequestTarget): Promise<string> => {
  return target === 'hosted' ? HOSTED_URL : getLocalBaseUrl();
};

async function requestJson<T>(
  target: RequestTarget,
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const base = await resolveBase(target);
  try {
    const res = await fetch(`${base}${path}`, {
      method,
      credentials: 'include',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(err.error || `HTTP ${res.status}`);
    }
    return res.json();
  } catch (err) {
    // If the local port changed under us, drop the cache so the next call
    // rediscovers. Surface the original error either way.
    if (target === 'local') invalidateLocalPort();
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

  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    credentials: 'include',
    body: form,
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || `HTTP ${res.status}`);
  }

  return res.json();
}
