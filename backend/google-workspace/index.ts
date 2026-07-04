// google-workspace/index.ts
// Local Google Workspace MCP server (Gmail + Calendar + Sheets + Drive + Docs + Slides)

import fs from 'fs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { google } from 'googleapis';
import { TOOL_DEFINITIONS, handleToolCall } from './gmail/tools.js';
import { CALENDAR_TOOL_DEFINITIONS, handleCalendarToolCall } from './calendar/tools.js';
import { SHEETS_TOOL_DEFINITIONS, handleSheetsToolCall } from './sheets/tools.js';
import { DRIVE_TOOL_DEFINITIONS, handleDriveToolCall } from './drive/tools.js';
import { DOCS_TOOL_DEFINITIONS, handleDocsToolCall } from './docs/tools.js';
import { SLIDES_TOOL_DEFINITIONS, handleSlidesToolCall } from './slides/tools.js';
import { parseUsableServices, type GoogleService } from '../services/mcp/googlePreflight.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('GOOGLE');

// ── Read credential paths from env (support both new and legacy names) ──
const oauthKeysPath = process.env.GOOGLE_WORKSPACE_OAUTH_PATH || process.env.GMAIL_OAUTH_PATH;
const credentialsPath = process.env.GOOGLE_WORKSPACE_CREDENTIALS_PATH || process.env.GMAIL_CREDENTIALS_PATH;

if (!oauthKeysPath || !credentialsPath) {
  log.error('Missing GOOGLE_WORKSPACE_OAUTH_PATH or GOOGLE_WORKSPACE_CREDENTIALS_PATH env vars');
  process.exit(1);
}

if (!fs.existsSync(oauthKeysPath) || !fs.existsSync(credentialsPath)) {
  log.error('Credential files not found');
  process.exit(1);
}

// ── Build authenticated clients ──
const oauthKeys = JSON.parse(fs.readFileSync(oauthKeysPath, 'utf-8'));
const credentials = JSON.parse(fs.readFileSync(credentialsPath, 'utf-8'));

const clientId = oauthKeys.installed?.client_id || oauthKeys.web?.client_id;
const clientSecret = oauthKeys.installed?.client_secret || oauthKeys.web?.client_secret;

if (!clientId || !clientSecret) {
  log.error('Invalid OAuth keys file - missing client_id or client_secret');
  process.exit(1);
}

const oauth2Client = new google.auth.OAuth2(clientId, clientSecret);
oauth2Client.setCredentials({
  access_token: credentials.access_token,
  refresh_token: credentials.refresh_token,
  expiry_date: credentials.expiry_date,
});

// Auto-refresh: persist updated tokens back to credentials file
oauth2Client.on('tokens', (tokens) => {
  const updated = { ...credentials, ...tokens };
  try {
    fs.writeFileSync(credentialsPath, JSON.stringify(updated, null, 2));
  } catch (err) {
    // Non-fatal — next launch will still have refresh_token — but log it.
    log.warn(`Failed to persist refreshed Google tokens: ${err instanceof Error ? err.message : String(err)}`);
  }
});

const gmail = google.gmail({ version: 'v1', auth: oauth2Client });
const calendar = google.calendar({ version: 'v3', auth: oauth2Client });
const sheets = google.sheets({ version: 'v4', auth: oauth2Client });
const drive = google.drive({ version: 'v3', auth: oauth2Client });
const docsClient = google.docs({ version: 'v1', auth: oauth2Client });
const slidesClient = google.slides({ version: 'v1', auth: oauth2Client });

// ── Build per-service tool name sets ──
const GMAIL_TOOL_NAMES = new Set(TOOL_DEFINITIONS.map((t) => t.name));
const CALENDAR_TOOL_NAMES = new Set(CALENDAR_TOOL_DEFINITIONS.map((t) => t.name));
const SHEETS_TOOL_NAMES = new Set(SHEETS_TOOL_DEFINITIONS.map((t) => t.name));
const DRIVE_TOOL_NAMES = new Set(DRIVE_TOOL_DEFINITIONS.map((t) => t.name));
const DOCS_TOOL_NAMES_SET = new Set(DOCS_TOOL_DEFINITIONS.map((t) => t.name));
const SLIDES_TOOL_NAMES = new Set(SLIDES_TOOL_DEFINITIONS.map((t) => t.name));

const TOOL_TO_SERVICE = (name: string): GoogleService | null => {
  if (GMAIL_TOOL_NAMES.has(name)) return 'gmail';
  if (CALENDAR_TOOL_NAMES.has(name)) return 'calendar';
  if (SHEETS_TOOL_NAMES.has(name)) return 'sheets';
  if (DRIVE_TOOL_NAMES.has(name)) return 'drive';
  if (DOCS_TOOL_NAMES_SET.has(name)) return 'docs';
  if (SLIDES_TOOL_NAMES.has(name)) return 'slides';
  return null;
};

// Gating: only expose tools whose underlying API + scope passed preflight.
// Empty / missing env = fall open (rely on runtime 403 wrapper instead).
const USABLE_SERVICES = parseUsableServices(process.env.GOOGLE_WORKSPACE_CAPABILITIES);
log.info(`Usable Google services: ${Array.from(USABLE_SERVICES).join(', ') || '(none)'}`);

const ALL_TOOL_DEFINITIONS = [
  ...TOOL_DEFINITIONS,
  ...CALENDAR_TOOL_DEFINITIONS,
  ...SHEETS_TOOL_DEFINITIONS,
  ...DRIVE_TOOL_DEFINITIONS,
  ...DOCS_TOOL_DEFINITIONS,
  ...SLIDES_TOOL_DEFINITIONS,
];

const FILTERED_TOOL_DEFINITIONS = ALL_TOOL_DEFINITIONS.filter((tool) => {
  const service = TOOL_TO_SERVICE(tool.name);
  return service === null ? true : USABLE_SERVICES.has(service);
});

// ── MCP Server ──
const server = new Server(
  { name: 'google-workspace', version: '1.0.0' },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: FILTERED_TOOL_DEFINITIONS,
}));

// Re-package Google API errors into agent-readable text. The model sees this
// string as the tool result and will relay it to the user — no UI plumbing
// required for graceful-degradation messages.
const friendlyError = (toolName: string, err: any): string => {
  const status = err?.code || err?.response?.status || err?.status;
  const apiMsg = err?.message || err?.response?.data?.error?.message || String(err);
  const lower = String(apiMsg).toLowerCase();
  const service = TOOL_TO_SERVICE(toolName);
  const serviceLabel: Record<GoogleService, string> = {
    gmail: 'Gmail', drive: 'Google Drive', calendar: 'Google Calendar',
    docs: 'Google Docs', sheets: 'Google Sheets', slides: 'Google Slides',
  };
  const label = service ? serviceLabel[service] : 'this Google service';

  if (status === 401 || lower.includes('invalid_grant')) {
    return `${label} authentication failed. Tell the user to disconnect and reconnect Google in Settings → Connections.`;
  }
  if (status === 403) {
    if (lower.includes('api has not been used') || lower.includes('not enabled') || lower.includes('service_disabled')) {
      return `${label} API is not enabled in the user's Google Cloud project. Tell the user to open Settings → Connections → Google → Setup Guide and enable the ${label} API, then click Re-check.`;
    }
    if (lower.includes('insufficient') || lower.includes('scope')) {
      return `${label} permission was not granted. Tell the user to add the ${label} scope in their Google OAuth consent screen, then disconnect and reconnect Google.`;
    }
    return `${label} returned 403. Tell the user to open Settings → Connections → Google → Re-check to fix.`;
  }
  // Don't leak raw upstream error text to the model/user — log it server-side
  // and return a generic message.
  log.warn(`${label} error (tool ${toolName}, status ${status ?? 'unknown'}): ${apiMsg}`);
  return `${label} encountered an unexpected error. Tell the user to try again, or open Settings → Connections → Google → Re-check if it persists.`;
};

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  // Defense in depth: a model that somehow held on to an old tool name will
  // bounce off this check instead of attempting a doomed API call.
  const service = TOOL_TO_SERVICE(name);
  if (service !== null && !USABLE_SERVICES.has(service)) {
    return {
      content: [{
        type: 'text',
        text: `${service} is not set up for this user. Ask them to open Settings → Connections → Google to fix it.`,
      }],
      isError: true,
    };
  }

  try {
    const a = (args ?? {}) as Record<string, unknown>;
    const result = SLIDES_TOOL_NAMES.has(name)
      ? await handleSlidesToolCall(name, a, slidesClient, drive)
      : DOCS_TOOL_NAMES_SET.has(name)
        ? await handleDocsToolCall(name, a, docsClient, drive)
        : DRIVE_TOOL_NAMES.has(name)
          ? await handleDriveToolCall(name, a, drive)
          : SHEETS_TOOL_NAMES.has(name)
            ? await handleSheetsToolCall(name, a, sheets, drive)
            : CALENDAR_TOOL_NAMES.has(name)
              ? await handleCalendarToolCall(name, a, calendar)
              : await handleToolCall(name, a, gmail);
    return { content: [{ type: 'text', text: result }] };
  } catch (err: unknown) {
    return { content: [{ type: 'text', text: friendlyError(name, err) }], isError: true };
  }
});

// ── Start ──
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  log.info('Server running on stdio');
}

main().catch((err) => {
  log.error('Fatal error:', err);
  process.exit(1);
});
