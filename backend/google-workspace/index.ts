#!/usr/bin/env node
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

// ── Read credential paths from env (support both new and legacy names) ──
const oauthKeysPath = process.env.GOOGLE_WORKSPACE_OAUTH_PATH || process.env.GMAIL_OAUTH_PATH;
const credentialsPath = process.env.GOOGLE_WORKSPACE_CREDENTIALS_PATH || process.env.GMAIL_CREDENTIALS_PATH;

if (!oauthKeysPath || !credentialsPath) {
  console.error('[Google Workspace MCP] Missing GOOGLE_WORKSPACE_OAUTH_PATH or GOOGLE_WORKSPACE_CREDENTIALS_PATH env vars');
  process.exit(1);
}

if (!fs.existsSync(oauthKeysPath) || !fs.existsSync(credentialsPath)) {
  console.error('[Google Workspace MCP] Credential files not found');
  process.exit(1);
}

// ── Build authenticated clients ──
const oauthKeys = JSON.parse(fs.readFileSync(oauthKeysPath, 'utf-8'));
const credentials = JSON.parse(fs.readFileSync(credentialsPath, 'utf-8'));

const clientId = oauthKeys.installed?.client_id || oauthKeys.web?.client_id;
const clientSecret = oauthKeys.installed?.client_secret || oauthKeys.web?.client_secret;

if (!clientId || !clientSecret) {
  console.error('[Google Workspace MCP] Invalid OAuth keys file — missing client_id or client_secret');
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
  } catch {
    // Non-fatal — next launch will still have refresh_token
  }
});

const gmail = google.gmail({ version: 'v1', auth: oauth2Client });
const calendar = google.calendar({ version: 'v3', auth: oauth2Client });
const sheets = google.sheets({ version: 'v4', auth: oauth2Client });
const drive = google.drive({ version: 'v3', auth: oauth2Client });
const docsClient = google.docs({ version: 'v1', auth: oauth2Client });
const slidesClient = google.slides({ version: 'v1', auth: oauth2Client });

// ── Build merged tool list ──
const ALL_TOOL_DEFINITIONS = [...TOOL_DEFINITIONS, ...CALENDAR_TOOL_DEFINITIONS, ...SHEETS_TOOL_DEFINITIONS, ...DRIVE_TOOL_DEFINITIONS, ...DOCS_TOOL_DEFINITIONS, ...SLIDES_TOOL_DEFINITIONS];
const CALENDAR_TOOL_NAMES = new Set(CALENDAR_TOOL_DEFINITIONS.map((t) => t.name));
const SHEETS_TOOL_NAMES = new Set(SHEETS_TOOL_DEFINITIONS.map((t) => t.name));
const DRIVE_TOOL_NAMES = new Set(DRIVE_TOOL_DEFINITIONS.map((t) => t.name));
const DOCS_TOOL_NAMES_SET = new Set(DOCS_TOOL_DEFINITIONS.map((t) => t.name));
const SLIDES_TOOL_NAMES = new Set(SLIDES_TOOL_DEFINITIONS.map((t) => t.name));

// ── MCP Server ──
const server = new Server(
  { name: 'google-workspace', version: '1.0.0' },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: ALL_TOOL_DEFINITIONS,
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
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
    const message = err instanceof Error ? err.message : String(err);
    return { content: [{ type: 'text', text: `Error: ${message}` }], isError: true };
  }
});

// ── Start ──
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('[Google Workspace MCP] Server running on stdio');
}

main().catch((err) => {
  console.error('[Google Workspace MCP] Fatal error:', err);
  process.exit(1);
});
