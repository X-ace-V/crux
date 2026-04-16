// Safely extract a readable message from any thrown value or error-like response.
// Never produces "[object Object]" — always returns a string.
//
// Handles (in priority order):
//   1. Axios / fetch response bodies with `.response.data.error` or `.response.data.message`
//   2. Native Error instances (err.message)
//   3. Plain objects with a string `.message` field
//   4. String errors
//   5. Fallback string (for unknown/non-stringifiable values)

export const extractErrorMessage = (err: unknown, fallback = 'Something went wrong'): string => {
  if (err == null) return fallback;

  // Axios-shape response body (backend sent structured error)
  const response = (err as { response?: { data?: unknown } }).response;
  const data = response?.data;
  if (data && typeof data === 'object') {
    const backend = data as { error?: unknown; message?: unknown };
    if (typeof backend.error === 'string' && backend.error) return backend.error;
    if (typeof backend.message === 'string' && backend.message) return backend.message;
  }
  if (typeof data === 'string' && data) return data;

  if (err instanceof Error) return err.message || fallback;

  if (typeof err === 'string') return err || fallback;

  if (typeof err === 'object') {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === 'string' && msg) return msg;
  }

  try {
    const json = JSON.stringify(err);
    if (json && json !== '{}') return json;
  } catch {
    // non-serializable — fall through
  }
  return fallback;
};
