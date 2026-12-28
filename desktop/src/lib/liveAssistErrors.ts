// src/lib/liveAssistErrors.ts
// Renderer-side mapping: backend error codes → human-readable UI strings.
// The backend sends a machine-readable code; this module turns that into
// something a non-technical user can act on, plus an optional "action" the
// UI can render as a button (e.g., open Settings).

export type LiveAssistErrorCode =
  | 'NO_KEY'
  | 'INVALID_KEY'
  | 'RATE_LIMIT'
  | 'QUOTA_EXCEEDED'
  | 'MODEL_UNAVAILABLE'
  | 'NETWORK'
  | 'TIMEOUT'
  | 'CONTENT_POLICY'
  | 'EMPTY_RESPONSE'
  | 'CANCELLED'
  | 'AUDIO_DEVICE_LOST'
  | 'SCREEN_PERM_REVOKED'
  | 'SCREEN_PERM_RESTART'
  | 'VAD_LOAD_FAILED'
  | 'WS_CLOSED'
  | 'MIC_DENIED'
  | 'LOOPBACK_UNAVAILABLE'
  | 'BACKEND_UNREACHABLE'
  | 'BAD_REQUEST'
  | 'INTERNAL';

export interface UiErrorAction {
  label: string;
  kind: 'open-settings' | 'open-system-permissions' | 'retry' | 'dismiss' | 'restart-app';
}

export interface UiError {
  /** Short headline (≤40 chars), shown as the toast title. */
  title: string;
  /** Longer explanation, shown under the title. For provider failures this is
   *  the provider's own message (e.g. "add credits or lower max_tokens"). */
  body: string;
  /** Whether the session stopped because of this. */
  terminal: boolean;
  /** Suggested action button; may be absent. */
  action?: UiErrorAction;
  /** Severity hint for styling. */
  severity: 'info' | 'warning' | 'error';
}

const providerLabel = (providerId?: string): string => {
  if (!providerId) return 'the provider';
  const names: Record<string, string> = {
    google: 'Google',
    openai: 'OpenAI',
    anthropic: 'Anthropic',
    xai: 'xAI',
    openrouter: 'OpenRouter',
    opencode: 'opencode',
    deepgram: 'Deepgram',
  };
  return names[providerId] || providerId;
};

export const toUiError = (
  code: LiveAssistErrorCode | string,
  backendMessage: string | undefined,
  providerId?: string,
): UiError => {
  switch (code) {
    case 'NO_KEY':
      return {
        title: 'No Deepgram key configured',
        body: 'Live Assist needs a Deepgram API key for speech-to-text. Add one in Settings → Keys.',
        terminal: true,
        severity: 'warning',
        action: { label: 'Open Settings', kind: 'open-settings' },
      };
    case 'INVALID_KEY':
      return {
        title: `Invalid ${providerLabel(providerId)} key`,
        body: backendMessage || 'Your API key was rejected. Check it in Settings.',
        terminal: true,
        severity: 'error',
        action: { label: 'Open Settings', kind: 'open-settings' },
      };
    case 'RATE_LIMIT':
      return {
        title: `${providerLabel(providerId)} is rate-limiting`,
        body: backendMessage || 'Rate limit reached. Try again in a moment.',
        terminal: false,
        severity: 'info',
      };
    case 'QUOTA_EXCEEDED':
      return {
        title: `${providerLabel(providerId)} out of credit`,
        body: backendMessage || 'Your account has no remaining balance for this provider.',
        terminal: true,
        severity: 'error',
        action: { label: 'Open Settings', kind: 'open-settings' },
      };
    case 'MODEL_UNAVAILABLE':
      return {
        title: 'Model not available',
        body: backendMessage || `The live-assist model is not on your ${providerLabel(providerId)} tier. Try another provider.`,
        terminal: false,
        severity: 'warning',
        action: { label: 'Open Settings', kind: 'open-settings' },
      };
    case 'NETWORK':
    case 'BACKEND_UNREACHABLE':
      // With a providerId it's the provider failing (5xx, overloaded): show its text. The backend leaves
      // providerId off when the user's own connection failed (ENOTFOUND, ECONNREFUSED, ...): "Connection lost".
      return {
        title: providerId ? `${providerLabel(providerId)} unavailable` : 'Connection lost',
        body: (providerId && backendMessage) || 'Live Assist paused. Will reconnect when the network is back.',
        terminal: false,
        severity: 'warning',
      };
    case 'TIMEOUT':
      return {
        title: 'Slow response',
        body: backendMessage || 'Provider took too long. Skipped this hint.',
        terminal: false,
        severity: 'info',
      };
    case 'CONTENT_POLICY':
    case 'EMPTY_RESPONSE':
      return {
        title: 'No hint',
        body: backendMessage || 'Nothing useful to add here.',
        terminal: false,
        severity: 'info',
      };
    case 'CANCELLED':
      return { title: 'Cancelled', body: '', terminal: false, severity: 'info' };
    case 'AUDIO_DEVICE_LOST':
      return {
        title: 'Microphone disconnected',
        body: 'Trying to reconnect…',
        terminal: false,
        severity: 'warning',
      };
    case 'SCREEN_PERM_REVOKED':
      return {
        title: 'Screen access revoked',
        body: 'Grant screen recording again to continue.',
        terminal: true,
        severity: 'error',
        action: { label: 'Open System Settings', kind: 'open-system-permissions' },
      };
    case 'SCREEN_PERM_RESTART':
      return {
        title: 'Restart to apply',
        body: 'You granted screen recording. Restart Crux so it can start sharing your screen.',
        terminal: true,
        severity: 'warning',
        action: { label: 'Restart Crux', kind: 'restart-app' },
      };
    case 'MIC_DENIED':
      return {
        title: 'Microphone blocked',
        body: 'Allow microphone access in system settings to use Live Assist.',
        terminal: true,
        severity: 'error',
        action: { label: 'Open System Settings', kind: 'open-system-permissions' },
      };
    case 'LOOPBACK_UNAVAILABLE':
      return {
        title: 'System audio unavailable',
        body: 'Continuing with microphone only.',
        terminal: false,
        severity: 'info',
      };
    case 'VAD_LOAD_FAILED':
      return {
        title: 'Speech engine failed',
        body: 'Restart the app to try again.',
        terminal: true,
        severity: 'error',
      };
    case 'WS_CLOSED':
      return {
        title: 'Live Assist disconnected',
        body: 'Reconnecting…',
        terminal: false,
        severity: 'info',
      };
    case 'INTERNAL':
    default:
      return {
        title: 'Live Assist error',
        body: backendMessage || 'Something went wrong. Try again.',
        terminal: true,
        severity: 'error',
        action: { label: 'Retry', kind: 'retry' },
      };
  }
};
