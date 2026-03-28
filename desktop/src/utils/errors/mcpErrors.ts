// utils/errors/mcpErrors.ts
import type { ErrorEntry } from './types';

export const mcpErrors: Record<string, ErrorEntry> = {
  MCP_AUTH_REQUIRED:     { title: 'Authorization Needed', message: 'Click Connect to authorize.', severity: 'warning' },
  MCP_CONNECT_FAILED:    { title: 'Connection Failed', message: 'Could not connect. Try again.', severity: 'error' },
  MCP_DISCONNECT_FAILED: { title: 'Disconnect Failed', message: 'Could not disconnect. Try again.', severity: 'error' },
  MCP_NOT_FOUND:         { title: 'Connector Not Found', message: 'This connector is unavailable.', severity: 'error' },
  MCP_URL_INVALID:       { title: 'Invalid URL', message: 'Check the URL format.', severity: 'error' },
  MCP_URL_REQUIRED:      { title: 'URL Required', message: 'Paste the MCP URL.', severity: 'error' },
  MCP_KEY_REQUIRED:      { title: 'API Key Required', message: 'Enter an API key for this connector.', severity: 'error' },
};
