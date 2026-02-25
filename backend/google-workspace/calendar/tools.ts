// google-workspace/calendar/tools.ts
// Tool definitions and handlers for Google Calendar in the Google Workspace MCP server

import type { calendar_v3 } from 'googleapis';

// ============================================================
// Tool Definitions (JSON Schema for MCP)
// ============================================================

export const CALENDAR_TOOL_DEFINITIONS = [
  {
    name: 'list_calendars',
    description: 'List all calendars accessible by the user.',
    inputSchema: {
      type: 'object' as const,
      properties: {},
    },
  },
  {
    name: 'get_events',
    description:
      'Get calendar events. Can fetch a single event by ID, list events in a time range, or search by keyword. Dates can be RFC3339 or YYYY-MM-DD (auto-converted).',
    inputSchema: {
      type: 'object' as const,
      properties: {
        calendarId: {
          type: 'string',
          description: 'Calendar ID (default: "primary")',
        },
        eventId: {
          type: 'string',
          description: 'Specific event ID to retrieve',
        },
        timeMin: {
          type: 'string',
          description: 'Start of time range (RFC3339 or YYYY-MM-DD)',
        },
        timeMax: {
          type: 'string',
          description: 'End of time range (RFC3339 or YYYY-MM-DD)',
        },
        maxResults: {
          type: 'number',
          description: 'Maximum number of events (default 25)',
        },
        query: {
          type: 'string',
          description: 'Free-text search query',
        },
      },
    },
  },
  {
    name: 'create_event',
    description:
      'Create a new calendar event. Supports attendees, Google Meet, reminders, visibility, transparency, and guest permissions.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        summary: { type: 'string', description: 'Event title' },
        startTime: {
          type: 'string',
          description: 'Start time (RFC3339 or YYYY-MM-DD)',
        },
        endTime: {
          type: 'string',
          description: 'End time (RFC3339 or YYYY-MM-DD)',
        },
        calendarId: {
          type: 'string',
          description: 'Calendar ID (default: "primary")',
        },
        description: { type: 'string', description: 'Event description' },
        location: { type: 'string', description: 'Event location' },
        attendees: {
          type: 'array',
          items: { type: 'string' },
          description: 'Email addresses of attendees',
        },
        timezone: {
          type: 'string',
          description: 'IANA timezone (e.g. "America/New_York"). Defaults to UTC.',
        },
        addGoogleMeet: {
          type: 'boolean',
          description: 'Add a Google Meet video conference link',
        },
        reminders: {
          type: 'object',
          description: 'Reminder overrides',
          properties: {
            useDefault: { type: 'boolean' },
            overrides: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  method: { type: 'string', enum: ['email', 'popup'] },
                  minutes: { type: 'number' },
                },
              },
            },
          },
        },
        visibility: {
          type: 'string',
          enum: ['default', 'public', 'private', 'confidential'],
          description: 'Event visibility',
        },
        transparency: {
          type: 'string',
          enum: ['opaque', 'transparent'],
          description: 'Whether the event blocks time (opaque) or not (transparent)',
        },
        guestsCanModify: {
          type: 'boolean',
          description: 'Whether guests can modify the event',
        },
        guestsCanInviteOthers: {
          type: 'boolean',
          description: 'Whether guests can invite other guests (default true)',
        },
        guestsCanSeeOtherGuests: {
          type: 'boolean',
          description: 'Whether guests can see other guests (default true)',
        },
      },
      required: ['summary', 'startTime', 'endTime'],
    },
  },
  {
    name: 'modify_event',
    description:
      'Update an existing calendar event. Only provided fields are changed; others are preserved.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        eventId: { type: 'string', description: 'The event ID to update' },
        calendarId: {
          type: 'string',
          description: 'Calendar ID (default: "primary")',
        },
        summary: { type: 'string', description: 'New event title' },
        startTime: { type: 'string', description: 'New start time (RFC3339 or YYYY-MM-DD)' },
        endTime: { type: 'string', description: 'New end time (RFC3339 or YYYY-MM-DD)' },
        description: { type: 'string', description: 'New description' },
        location: { type: 'string', description: 'New location' },
        attendees: {
          type: 'array',
          items: { type: 'string' },
          description: 'New attendee list (replaces existing)',
        },
        timezone: { type: 'string', description: 'IANA timezone' },
        addGoogleMeet: {
          type: 'boolean',
          description: 'Add a Google Meet link (if not already present)',
        },
        reminders: {
          type: 'object',
          properties: {
            useDefault: { type: 'boolean' },
            overrides: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  method: { type: 'string', enum: ['email', 'popup'] },
                  minutes: { type: 'number' },
                },
              },
            },
          },
        },
        visibility: {
          type: 'string',
          enum: ['default', 'public', 'private', 'confidential'],
        },
        transparency: {
          type: 'string',
          enum: ['opaque', 'transparent'],
        },
        guestsCanModify: { type: 'boolean' },
        guestsCanInviteOthers: { type: 'boolean' },
        guestsCanSeeOtherGuests: { type: 'boolean' },
      },
      required: ['eventId'],
    },
  },
  {
    name: 'delete_event',
    description: 'Delete a calendar event.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        eventId: { type: 'string', description: 'The event ID to delete' },
        calendarId: {
          type: 'string',
          description: 'Calendar ID (default: "primary")',
        },
      },
      required: ['eventId'],
    },
  },
  {
    name: 'query_freebusy',
    description:
      'Check free/busy status for one or more calendars over a time range.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        timeMin: {
          type: 'string',
          description: 'Start of time range (RFC3339 or YYYY-MM-DD)',
        },
        timeMax: {
          type: 'string',
          description: 'End of time range (RFC3339 or YYYY-MM-DD)',
        },
        calendarIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Calendar IDs to check (default: ["primary"])',
        },
        groupExpansionMax: {
          type: 'number',
          description: 'Maximum number of calendars to expand from a group (default: unlimited)',
        },
        calendarExpansionMax: {
          type: 'number',
          description: 'Maximum number of calendars to expand (default: unlimited)',
        },
      },
      required: ['timeMin', 'timeMax'],
    },
  },
];

// ============================================================
// Helpers
// ============================================================

/**
 * Normalize time strings: accepts YYYY-MM-DD or datetime without timezone
 * and converts to proper RFC3339. Matches reference repo behaviour.
 */
function normalizeTime(time: string | undefined): string | undefined {
  if (!time) return undefined;

  // Date-only (YYYY-MM-DD) → append T00:00:00Z
  if (/^\d{4}-\d{2}-\d{2}$/.test(time)) {
    return `${time}T00:00:00Z`;
  }

  // Datetime without timezone (YYYY-MM-DDTHH:MM:SS) → append Z
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(time)) {
    return `${time}Z`;
  }

  return time;
}

function buildEventBody(args: Record<string, unknown>): calendar_v3.Schema$Event {
  const timezone = (args.timezone as string) || 'UTC';
  const event: calendar_v3.Schema$Event = {};

  if (args.summary !== undefined) event.summary = args.summary as string;
  if (args.description !== undefined) event.description = args.description as string;
  if (args.location !== undefined) event.location = args.location as string;

  if (args.startTime !== undefined) {
    event.start = { dateTime: normalizeTime(args.startTime as string), timeZone: timezone };
  }
  if (args.endTime !== undefined) {
    event.end = { dateTime: normalizeTime(args.endTime as string), timeZone: timezone };
  }

  if (args.attendees !== undefined) {
    event.attendees = (args.attendees as string[]).map((email) => ({ email }));
  }

  if (args.addGoogleMeet) {
    event.conferenceData = {
      createRequest: {
        requestId: `meet-${Date.now()}`,
        conferenceSolutionKey: { type: 'hangoutsMeet' },
      },
    };
  }

  if (args.reminders !== undefined) {
    event.reminders = args.reminders as calendar_v3.Schema$Event['reminders'];
  }

  if (args.visibility !== undefined) event.visibility = args.visibility as string;
  if (args.transparency !== undefined) event.transparency = args.transparency as string;

  // Guest permissions
  if (args.guestsCanModify !== undefined) event.guestsCanModify = args.guestsCanModify as boolean;
  if (args.guestsCanInviteOthers !== undefined) event.guestsCanInviteOthers = args.guestsCanInviteOthers as boolean;
  if (args.guestsCanSeeOtherGuests !== undefined) event.guestsCanSeeOtherGuests = args.guestsCanSeeOtherGuests as boolean;

  return event;
}

function formatEvent(event: calendar_v3.Schema$Event) {
  return {
    id: event.id,
    summary: event.summary,
    description: event.description,
    location: event.location,
    start: event.start,
    end: event.end,
    attendees: event.attendees?.map((a) => ({
      email: a.email,
      responseStatus: a.responseStatus,
      organizer: a.organizer,
      optional: a.optional,
      self: a.self,
    })),
    hangoutLink: event.hangoutLink,
    conferenceData: event.conferenceData
      ? {
          entryPoints: event.conferenceData.entryPoints,
          conferenceSolution: event.conferenceData.conferenceSolution,
        }
      : undefined,
    htmlLink: event.htmlLink,
    status: event.status,
    visibility: event.visibility,
    transparency: event.transparency,
    guestsCanModify: event.guestsCanModify,
    guestsCanInviteOthers: event.guestsCanInviteOthers,
    guestsCanSeeOtherGuests: event.guestsCanSeeOtherGuests,
    reminders: event.reminders,
    attachments: event.attachments?.map((att) => ({
      title: att.title,
      fileUrl: att.fileUrl,
      fileId: att.fileId,
      mimeType: att.mimeType,
    })),
    creator: event.creator,
    organizer: event.organizer,
    created: event.created,
    updated: event.updated,
  };
}

// ============================================================
// Tool Handler Dispatcher
// ============================================================

export async function handleCalendarToolCall(
  name: string,
  args: Record<string, unknown>,
  calendar: calendar_v3.Calendar,
): Promise<string> {
  switch (name) {
    case 'list_calendars': {
      const res = await calendar.calendarList.list();
      const calendars = (res.data.items || []).map((c) => ({
        id: c.id,
        summary: c.summary,
        description: c.description,
        primary: c.primary,
        accessRole: c.accessRole,
        backgroundColor: c.backgroundColor,
        timeZone: c.timeZone,
      }));
      return JSON.stringify({ calendars });
    }

    case 'get_events': {
      const calendarId = (args.calendarId as string) || 'primary';
      const eventId = args.eventId as string | undefined;

      // Single event by ID
      if (eventId) {
        const res = await calendar.events.get({ calendarId, eventId });
        return JSON.stringify(formatEvent(res.data));
      }

      // List events
      const params: calendar_v3.Params$Resource$Events$List = {
        calendarId,
        maxResults: (args.maxResults as number) || 25,
        singleEvents: true,
        orderBy: 'startTime',
      };
      if (args.timeMin) params.timeMin = normalizeTime(args.timeMin as string);
      if (args.timeMax) params.timeMax = normalizeTime(args.timeMax as string);
      if (args.query) params.q = args.query as string;

      // Default to upcoming events if no time range specified
      if (!args.timeMin && !args.timeMax && !args.query) {
        params.timeMin = new Date().toISOString();
      }

      const res = await calendar.events.list(params);
      const events = (res.data.items || []).map(formatEvent);
      return JSON.stringify({ events, nextPageToken: res.data.nextPageToken });
    }

    case 'create_event': {
      const calendarId = (args.calendarId as string) || 'primary';
      const eventBody = buildEventBody(args);

      const res = await calendar.events.insert({
        calendarId,
        requestBody: eventBody,
        conferenceDataVersion: args.addGoogleMeet ? 1 : 0,
        sendUpdates: args.attendees ? 'all' : 'none',
      });

      return JSON.stringify(formatEvent(res.data));
    }

    case 'modify_event': {
      const calendarId = (args.calendarId as string) || 'primary';
      const eventId = args.eventId as string;

      // Fetch existing event to merge
      const existing = await calendar.events.get({ calendarId, eventId });
      const patch = buildEventBody(args);

      // Merge: only override fields that were explicitly provided
      const merged: calendar_v3.Schema$Event = { ...existing.data, ...patch };

      // Preserve existing start/end if not provided
      if (args.startTime === undefined) merged.start = existing.data.start;
      if (args.endTime === undefined) merged.end = existing.data.end;

      const res = await calendar.events.update({
        calendarId,
        eventId,
        requestBody: merged,
        conferenceDataVersion: args.addGoogleMeet ? 1 : 0,
        sendUpdates: args.attendees ? 'all' : 'none',
      });

      return JSON.stringify(formatEvent(res.data));
    }

    case 'delete_event': {
      const calendarId = (args.calendarId as string) || 'primary';
      const eventId = args.eventId as string;

      await calendar.events.delete({
        calendarId,
        eventId,
        sendUpdates: 'all',
      });

      return JSON.stringify({ deleted: true, eventId });
    }

    case 'query_freebusy': {
      const calendarIds = (args.calendarIds as string[]) || ['primary'];

      const requestBody: calendar_v3.Schema$FreeBusyRequest = {
        timeMin: normalizeTime(args.timeMin as string),
        timeMax: normalizeTime(args.timeMax as string),
        items: calendarIds.map((id) => ({ id })),
      };

      if (args.groupExpansionMax !== undefined) {
        requestBody.groupExpansionMax = args.groupExpansionMax as number;
      }
      if (args.calendarExpansionMax !== undefined) {
        requestBody.calendarExpansionMax = args.calendarExpansionMax as number;
      }

      const res = await calendar.freebusy.query({ requestBody });

      const calendars: Record<string, unknown> = {};
      for (const [id, data] of Object.entries(res.data.calendars || {})) {
        calendars[id] = {
          busy: data.busy,
          errors: data.errors,
        };
      }

      return JSON.stringify({ calendars });
    }

    default:
      throw new Error(`Unknown calendar tool: ${name}`);
  }
}
