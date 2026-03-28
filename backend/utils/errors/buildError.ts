// utils/errors/buildError.ts
// Builds a structured error response for HTTP replies.

export const buildError = (
  code: string,
  detail?: string,
  extra?: Record<string, any>,
) => ({
  error: {
    code,
    message: detail || code,
    ...extra,
  },
});
