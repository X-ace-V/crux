// services/mcp/googlePreflight.ts
// Probes each Google service after OAuth to determine which ones are usable
// for the current user. The agent only sees tools whose service is `ok`;
// the UI shows a human-readable hint + a fix link for any that isn't.

import { google } from 'googleapis';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('GOOGLE_PREFLIGHT');

export type ServiceStatus =
  | 'ok'
  | 'api_disabled'
  | 'scope_missing'
  | 'invalid_credentials'
  | 'unknown'
  | 'other';

export type GoogleService = 'gmail' | 'drive' | 'calendar' | 'docs' | 'sheets' | 'slides';

export interface ServiceCapability {
  status: ServiceStatus;
  message: string;
  fixUrl?: string;
}

export type GoogleCapabilityMap = Record<GoogleService, ServiceCapability>;

const SERVICE_LABEL: Record<GoogleService, string> = {
  gmail: 'Gmail',
  drive: 'Google Drive',
  calendar: 'Google Calendar',
  docs: 'Google Docs',
  sheets: 'Google Sheets',
  slides: 'Google Slides',
};

const API_LIBRARY_LINK: Record<GoogleService, string> = {
  gmail: 'https://console.cloud.google.com/apis/library/gmail.googleapis.com',
  drive: 'https://console.cloud.google.com/apis/library/drive.googleapis.com',
  calendar: 'https://console.cloud.google.com/apis/library/calendar-json.googleapis.com',
  docs: 'https://console.cloud.google.com/apis/library/docs.googleapis.com',
  sheets: 'https://console.cloud.google.com/apis/library/sheets.googleapis.com',
  slides: 'https://console.cloud.google.com/apis/library/slides.googleapis.com',
};

const CONSENT_SCREEN_LINK = 'https://console.cloud.google.com/auth/scopes';

export interface PreflightCredentials {
  clientId: string;
  clientSecret: string;
  accessToken: string;
  refreshToken?: string;
}

const buildAuth = (creds: PreflightCredentials) => {
  const oauth2Client = new google.auth.OAuth2(creds.clientId, creds.clientSecret);
  oauth2Client.setCredentials({
    access_token: creds.accessToken,
    refresh_token: creds.refreshToken,
  });
  return oauth2Client;
};

const ok = (service: GoogleService): ServiceCapability => ({
  status: 'ok',
  message: `${SERVICE_LABEL[service]} is connected and ready.`,
});

const classify = (service: GoogleService, err: any): ServiceCapability => {
  const httpStatus = err?.code || err?.response?.status || err?.status;
  const apiMessage = err?.message || err?.response?.data?.error?.message || String(err);
  const apiErrors = err?.errors || err?.response?.data?.error?.errors || [];
  const reason = apiErrors[0]?.reason || '';
  const lower = String(apiMessage).toLowerCase();
  const label = SERVICE_LABEL[service];

  // Token-level problems take precedence — point them at reconnect.
  if (httpStatus === 401
      || lower.includes('invalid_grant')
      || lower.includes('invalid client')
      || lower.includes('unauthorized_client')) {
    return {
      status: 'invalid_credentials',
      message: 'Your Google Client ID or Client Secret looks wrong, or the token has been revoked. Open Settings → Connections → Google → Setup Guide and re-paste your keys, then reconnect.',
    };
  }

  if (httpStatus === 403) {
    // API not enabled in the user's GCP project
    if (lower.includes('api has not been used')
        || lower.includes('has not enabled')
        || lower.includes('api is not enabled')
        || lower.includes('service_disabled')
        || reason === 'accessNotConfigured'
        || reason === 'SERVICE_DISABLED') {
      return {
        status: 'api_disabled',
        message: `The ${label} API isn't turned on in your Google Cloud project. Open the link, click Enable, wait a moment, then re-check.`,
        fixUrl: API_LIBRARY_LINK[service],
      };
    }

    // Scope missing — either not declared in consent screen or not granted at consent time
    if (lower.includes('insufficient')
        || lower.includes('scope')
        || lower.includes('access_token_scope_insufficient')
        || reason === 'insufficientPermissions'
        || reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT'
        || reason === 'forbidden') {
      return {
        status: 'scope_missing',
        message: `${label} permission wasn't granted. Add the ${label} scope to your OAuth consent screen, then disconnect and reconnect Google.`,
        fixUrl: CONSENT_SCREEN_LINK,
      };
    }

    return {
      status: 'scope_missing',
      message: `${label} access was denied (403). Check that the ${label} scope is in your OAuth consent screen and that you granted it at sign-in.`,
      fixUrl: CONSENT_SCREEN_LINK,
    };
  }

  log.warn(`Preflight ${service} unclassified error:`, apiMessage);
  return {
    status: 'other',
    message: `${label} check failed: ${apiMessage}`,
  };
};

// docs/sheets/slides have no cheap "list" endpoint — the trick is to call .get()
// with a clearly-invalid ID. If the API is enabled and the scope is granted,
// Google returns 404 (not found). 403 still means disabled / missing scope.
const probeWithFakeId = async (
  service: GoogleService,
  call: () => Promise<unknown>,
): Promise<ServiceCapability> => {
  try {
    await call();
    return ok(service);
  } catch (err: any) {
    const httpStatus = err?.code || err?.response?.status || err?.status;
    if (httpStatus === 404) return ok(service);
    return classify(service, err);
  }
};

const FAKE_ID = '0000000000000000000000000000000000000000000';

export const runGooglePreflight = async (
  creds: PreflightCredentials,
): Promise<GoogleCapabilityMap> => {
  const auth = buildAuth(creds);

  const tasks: Array<[GoogleService, () => Promise<ServiceCapability>]> = [
    ['gmail', async () => {
      try {
        await google.gmail({ version: 'v1', auth }).users.getProfile({ userId: 'me' });
        return ok('gmail');
      } catch (err) { return classify('gmail', err); }
    }],
    ['drive', async () => {
      try {
        await google.drive({ version: 'v3', auth }).about.get({ fields: 'user' });
        return ok('drive');
      } catch (err) { return classify('drive', err); }
    }],
    ['calendar', async () => {
      try {
        await google.calendar({ version: 'v3', auth }).calendars.get({ calendarId: 'primary' });
        return ok('calendar');
      } catch (err) { return classify('calendar', err); }
    }],
    ['docs', () => probeWithFakeId('docs',
      () => google.docs({ version: 'v1', auth }).documents.get({ documentId: FAKE_ID }))],
    ['sheets', () => probeWithFakeId('sheets',
      () => google.sheets({ version: 'v4', auth }).spreadsheets.get({ spreadsheetId: FAKE_ID }))],
    ['slides', () => probeWithFakeId('slides',
      () => google.slides({ version: 'v1', auth }).presentations.get({ presentationId: FAKE_ID }))],
  ];

  const entries = await Promise.all(tasks.map(async ([service, run]) => {
    const capability = await run();
    return [service, capability] as const;
  }));

  const map = {} as GoogleCapabilityMap;
  for (const [service, capability] of entries) {
    map[service] = capability;
  }
  return map;
};

// Convenience used by the spawned MCP server: pull a Set<service> of usable
// services from a serialized map (passed in via env var to keep the contract
// between the host and the subprocess simple).
export const parseUsableServices = (json: string | undefined): Set<GoogleService> => {
  const usable = new Set<GoogleService>();
  if (!json) {
    // No map at all → fall open. The MCP server's own tool dispatch will still
    // surface 403s through a friendly wrapper.
    (['gmail', 'drive', 'calendar', 'docs', 'sheets', 'slides'] as GoogleService[])
      .forEach((s) => usable.add(s));
    return usable;
  }
  try {
    const parsed = JSON.parse(json) as GoogleCapabilityMap;
    for (const service of Object.keys(parsed) as GoogleService[]) {
      if (parsed[service]?.status === 'ok') usable.add(service);
    }
  } catch {
    return usable;
  }
  return usable;
};
