// google-workspace/tools.ts
// Tool definitions and handlers for the local Google Workspace MCP server

import fs from 'fs';
import path from 'path';
import type { gmail_v1 } from 'googleapis';
import nodemailer from 'nodemailer';

// ============================================================
// Tool Definitions (JSON Schema for MCP)
// ============================================================

export const TOOL_DEFINITIONS = [
  // ── Email tools ──
  {
    name: 'send_email',
    description: 'Send an email. Supports replies (threadId), HTML, attachments (file paths), cc/bcc.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        to: { type: 'string', description: 'Recipient email address(es), comma-separated' },
        subject: { type: 'string', description: 'Email subject' },
        body: { type: 'string', description: 'Email body (plain text)' },
        htmlBody: { type: 'string', description: 'Email body (HTML). If provided, sends as HTML or multipart.' },
        cc: { type: 'string', description: 'CC email address(es), comma-separated' },
        bcc: { type: 'string', description: 'BCC email address(es), comma-separated' },
        isHtml: { type: 'boolean', description: 'Whether body is HTML (simpler alternative to htmlBody)', default: false },
        threadId: { type: 'string', description: 'Thread ID to reply to (makes this a reply in the thread)' },
        inReplyTo: { type: 'string', description: 'Message-ID header of the message being replied to' },
        attachments: { type: 'array', items: { type: 'string' }, description: 'Array of absolute file paths to attach' },
      },
      required: ['to', 'subject', 'body'],
    },
  },
  {
    name: 'draft_email',
    description: 'Create an email draft. Supports replies (threadId), HTML, attachments (file paths), cc/bcc.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        to: { type: 'string', description: 'Recipient email address(es), comma-separated' },
        subject: { type: 'string', description: 'Email subject' },
        body: { type: 'string', description: 'Email body (plain text)' },
        htmlBody: { type: 'string', description: 'Email body (HTML). If provided, sends as HTML or multipart.' },
        cc: { type: 'string', description: 'CC email address(es), comma-separated' },
        bcc: { type: 'string', description: 'BCC email address(es), comma-separated' },
        isHtml: { type: 'boolean', description: 'Whether body is HTML (simpler alternative to htmlBody)', default: false },
        threadId: { type: 'string', description: 'Thread ID to reply to' },
        inReplyTo: { type: 'string', description: 'Message-ID header of the message being replied to' },
        attachments: { type: 'array', items: { type: 'string' }, description: 'Array of absolute file paths to attach' },
      },
      required: ['to', 'subject', 'body'],
    },
  },
  {
    name: 'read_email',
    description: 'Get the full content of an email by message ID, including attachment metadata.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        messageId: { type: 'string', description: 'The Gmail message ID' },
      },
      required: ['messageId'],
    },
  },
  {
    name: 'search_emails',
    description: 'Search emails using Gmail query syntax',
    inputSchema: {
      type: 'object' as const,
      properties: {
        query: { type: 'string', description: 'Gmail search query (e.g. "from:user@example.com is:unread")' },
        maxResults: { type: 'number', description: 'Maximum number of results (default 10)', default: 10 },
      },
      required: ['query'],
    },
  },
  {
    name: 'modify_email',
    description: 'Add or remove labels on a message',
    inputSchema: {
      type: 'object' as const,
      properties: {
        messageId: { type: 'string', description: 'The Gmail message ID' },
        addLabelIds: { type: 'array', items: { type: 'string' }, description: 'Label IDs to add' },
        removeLabelIds: { type: 'array', items: { type: 'string' }, description: 'Label IDs to remove' },
      },
      required: ['messageId'],
    },
  },
  {
    name: 'delete_email',
    description: 'Permanently delete an email',
    inputSchema: {
      type: 'object' as const,
      properties: {
        messageId: { type: 'string', description: 'The Gmail message ID' },
      },
      required: ['messageId'],
    },
  },
  {
    name: 'batch_modify_emails',
    description: 'Bulk add/remove labels on multiple messages (chunked at 50, retries individually on failure)',
    inputSchema: {
      type: 'object' as const,
      properties: {
        messageIds: { type: 'array', items: { type: 'string' }, description: 'Message IDs to modify' },
        addLabelIds: { type: 'array', items: { type: 'string' }, description: 'Label IDs to add' },
        removeLabelIds: { type: 'array', items: { type: 'string' }, description: 'Label IDs to remove' },
        batchSize: { type: 'number', description: 'Messages per batch (default 50)', default: 50 },
      },
      required: ['messageIds'],
    },
  },
  {
    name: 'batch_delete_emails',
    description: 'Permanently delete multiple emails (chunked at 50, retries individually on failure)',
    inputSchema: {
      type: 'object' as const,
      properties: {
        messageIds: { type: 'array', items: { type: 'string' }, description: 'Message IDs to delete' },
        batchSize: { type: 'number', description: 'Messages per batch (default 50)', default: 50 },
      },
      required: ['messageIds'],
    },
  },

  // ── Label tools ──
  {
    name: 'list_email_labels',
    description: 'List all Gmail labels',
    inputSchema: {
      type: 'object' as const,
      properties: {},
    },
  },
  {
    name: 'create_label',
    description: 'Create a new Gmail label',
    inputSchema: {
      type: 'object' as const,
      properties: {
        name: { type: 'string', description: 'Label name' },
        messageListVisibility: { type: 'string', enum: ['show', 'hide'], description: 'Show/hide in message list' },
        labelListVisibility: { type: 'string', enum: ['labelShow', 'labelShowIfUnread', 'labelHide'], description: 'Show/hide in label list' },
      },
      required: ['name'],
    },
  },
  {
    name: 'update_label',
    description: 'Update an existing Gmail label',
    inputSchema: {
      type: 'object' as const,
      properties: {
        labelId: { type: 'string', description: 'The label ID' },
        name: { type: 'string', description: 'New label name' },
        messageListVisibility: { type: 'string', enum: ['show', 'hide'] },
        labelListVisibility: { type: 'string', enum: ['labelShow', 'labelShowIfUnread', 'labelHide'] },
      },
      required: ['labelId'],
    },
  },
  {
    name: 'delete_label',
    description: 'Delete a Gmail label',
    inputSchema: {
      type: 'object' as const,
      properties: {
        labelId: { type: 'string', description: 'The label ID to delete' },
      },
      required: ['labelId'],
    },
  },
  {
    name: 'get_or_create_label',
    description: 'Get an existing label by name, or create it if it does not exist',
    inputSchema: {
      type: 'object' as const,
      properties: {
        name: { type: 'string', description: 'Label name to find or create' },
      },
      required: ['name'],
    },
  },

  // ── Filter tools ──
  {
    name: 'create_filter',
    description: 'Create a Gmail filter',
    inputSchema: {
      type: 'object' as const,
      properties: {
        criteria: {
          type: 'object',
          description: 'Filter criteria',
          properties: {
            from: { type: 'string' },
            to: { type: 'string' },
            subject: { type: 'string' },
            query: { type: 'string' },
            negatedQuery: { type: 'string' },
            hasAttachment: { type: 'boolean' },
            excludeChats: { type: 'boolean' },
            size: { type: 'number' },
            sizeComparison: { type: 'string', enum: ['larger', 'smaller'] },
          },
        },
        action: {
          type: 'object',
          description: 'Filter action',
          properties: {
            addLabelIds: { type: 'array', items: { type: 'string' } },
            removeLabelIds: { type: 'array', items: { type: 'string' } },
            forward: { type: 'string' },
          },
        },
      },
      required: ['criteria', 'action'],
    },
  },
  {
    name: 'list_filters',
    description: 'List all Gmail filters',
    inputSchema: {
      type: 'object' as const,
      properties: {},
    },
  },
  {
    name: 'get_filter',
    description: 'Get a specific Gmail filter by ID',
    inputSchema: {
      type: 'object' as const,
      properties: {
        filterId: { type: 'string', description: 'The filter ID' },
      },
      required: ['filterId'],
    },
  },
  {
    name: 'delete_filter',
    description: 'Delete a Gmail filter',
    inputSchema: {
      type: 'object' as const,
      properties: {
        filterId: { type: 'string', description: 'The filter ID to delete' },
      },
      required: ['filterId'],
    },
  },

  // ── Attachment tools ──
  {
    name: 'download_attachment',
    description: 'Download an email attachment. Returns base64 data, or saves to savePath if provided.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        messageId: { type: 'string', description: 'The Gmail message ID containing the attachment' },
        attachmentId: { type: 'string', description: 'The attachment ID (from the message parts)' },
        filename: { type: 'string', description: 'Filename for saving (used with savePath)' },
        savePath: { type: 'string', description: 'Directory path to save the file to (optional - if omitted, returns base64)' },
      },
      required: ['messageId', 'attachmentId'],
    },
  },

  // ── Template filter tools ──
  {
    name: 'create_filter_from_template',
    description: 'Create a Gmail filter from a predefined template. Templates: fromSender, withSubject, withAttachments, largeEmails, containingText, mailingList.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        template: {
          type: 'string',
          enum: ['fromSender', 'withSubject', 'withAttachments', 'largeEmails', 'containingText', 'mailingList'],
          description: 'Template name',
        },
        value: { type: 'string', description: 'Template value (e.g. sender email, subject text, size in bytes, mailing list address)' },
        action: {
          type: 'object',
          description: 'Filter action to apply',
          properties: {
            addLabelIds: { type: 'array', items: { type: 'string' } },
            removeLabelIds: { type: 'array', items: { type: 'string' } },
            forward: { type: 'string' },
          },
        },
      },
      required: ['template', 'action'],
    },
  },
];

// ============================================================
// Helpers
// ============================================================

const BATCH_SIZE = 50;

/** Chunk an array into pieces of `size` */
function chunk<T>(arr: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size));
  }
  return chunks;
}

/**
 * Strip CR/LF (and fold) from a header value to prevent header injection.
 */
function sanitizeHeader(v: string): string {
  return v.replace(/[\r\n]+/g, ' ').trim();
}

/**
 * Build a raw RFC822 email string (base64url-encoded).
 * Used for simple emails without attachments.
 */
function buildRawEmail(opts: {
  to: string;
  subject: string;
  body: string;
  cc?: string;
  bcc?: string;
  isHtml?: boolean;
  htmlBody?: string;
  inReplyTo?: string;
  references?: string;
}): string {
  const hasHtmlBody = !!opts.htmlBody;
  const isHtml = opts.isHtml || hasHtmlBody;

  const headers = [
    `To: ${sanitizeHeader(opts.to)}`,
    ...(opts.cc ? [`Cc: ${sanitizeHeader(opts.cc)}`] : []),
    ...(opts.bcc ? [`Bcc: ${sanitizeHeader(opts.bcc)}`] : []),
    `Subject: ${sanitizeHeader(opts.subject)}`,
    ...(opts.inReplyTo ? [`In-Reply-To: ${sanitizeHeader(opts.inReplyTo)}`, `References: ${sanitizeHeader(opts.references || opts.inReplyTo)}`] : []),
  ];

  if (hasHtmlBody && opts.body) {
    // multipart/alternative: both plain and HTML
    const boundary = '----=_Part_' + Date.now().toString(36);
    headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
    const parts = [
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset=utf-8',
      '',
      opts.body,
      `--${boundary}`,
      'Content-Type: text/html; charset=utf-8',
      '',
      opts.htmlBody!,
      `--${boundary}--`,
    ];
    return encodeRaw(headers.join('\r\n') + '\r\n' + parts.join('\r\n'));
  }

  const contentType = isHtml ? 'text/html' : 'text/plain';
  headers.push(`Content-Type: ${contentType}; charset=utf-8`);
  const content = hasHtmlBody ? opts.htmlBody! : opts.body;
  return encodeRaw(headers.join('\r\n') + '\r\n\r\n' + content);
}

/**
 * Build a raw RFC822 email with attachments using nodemailer.
 */
async function buildRawEmailWithAttachments(opts: {
  to: string;
  subject: string;
  body: string;
  htmlBody?: string;
  cc?: string;
  bcc?: string;
  isHtml?: boolean;
  inReplyTo?: string;
  references?: string;
  attachments: string[];
}): Promise<string> {
  const transport = nodemailer.createTransport({ streamTransport: true });

  const mailOpts: Parameters<typeof transport.sendMail>[0] = {
    to: opts.to,
    subject: opts.subject,
    ...(opts.cc && { cc: opts.cc }),
    ...(opts.bcc && { bcc: opts.bcc }),
    ...(opts.inReplyTo && {
      inReplyTo: opts.inReplyTo,
      references: opts.references || opts.inReplyTo,
    }),
    attachments: opts.attachments.map(filePath => ({
      filename: path.basename(filePath),
      path: filePath,
    })),
  };

  if (opts.htmlBody) {
    mailOpts.text = opts.body;
    mailOpts.html = opts.htmlBody;
  } else if (opts.isHtml) {
    mailOpts.html = opts.body;
  } else {
    mailOpts.text = opts.body;
  }

  const info = await transport.sendMail(mailOpts);
  const message = info.message;
  const rawBuffer = Buffer.isBuffer(message) ? message : await streamToBuffer(message as NodeJS.ReadableStream);
  return encodeRaw(rawBuffer.toString('utf-8'));
}

function encodeRaw(raw: string): string {
  return Buffer.from(raw)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function streamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    stream.on('data', (chunk: Buffer) => chunks.push(chunk));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
}

interface AttachmentMeta {
  attachmentId: string;
  filename: string;
  mimeType: string;
  size: number;
}

/** Recursively extract attachment metadata from message parts */
function extractAttachments(parts: gmail_v1.Schema$MessagePart[] | undefined): AttachmentMeta[] {
  if (!parts) return [];
  const attachments: AttachmentMeta[] = [];
  for (const part of parts) {
    if (part.filename && part.body?.attachmentId) {
      attachments.push({
        attachmentId: part.body.attachmentId,
        filename: part.filename,
        mimeType: part.mimeType || 'application/octet-stream',
        size: part.body.size || 0,
      });
    }
    if (part.parts) {
      attachments.push(...extractAttachments(part.parts));
    }
  }
  return attachments;
}

function extractBody(payload: gmail_v1.Schema$MessagePart | undefined): string {
  if (!payload) return '';

  // Simple body
  if (payload.body?.data) {
    return Buffer.from(payload.body.data, 'base64').toString('utf-8');
  }

  // Multipart — prefer text/plain, fallback to text/html
  if (payload.parts) {
    const textPart = payload.parts.find(p => p.mimeType === 'text/plain');
    if (textPart?.body?.data) {
      return Buffer.from(textPart.body.data, 'base64').toString('utf-8');
    }
    const htmlPart = payload.parts.find(p => p.mimeType === 'text/html');
    if (htmlPart?.body?.data) {
      return Buffer.from(htmlPart.body.data, 'base64').toString('utf-8');
    }
    // Recurse into nested multipart
    for (const part of payload.parts) {
      const nested = extractBody(part);
      if (nested) return nested;
    }
  }

  return '';
}

function getHeader(headers: gmail_v1.Schema$MessagePartHeader[] | undefined, name: string): string {
  return headers?.find(h => h.name?.toLowerCase() === name.toLowerCase())?.value || '';
}

// ============================================================
// Tool Handler Dispatcher
// ============================================================

export async function handleToolCall(
  name: string,
  args: Record<string, unknown>,
  gmail: gmail_v1.Gmail,
): Promise<string> {
  switch (name) {
    // ── Email ──
    case 'send_email': {
      const attachments = args.attachments as string[] | undefined;
      const emailOpts = {
        to: args.to as string,
        subject: args.subject as string,
        body: args.body as string,
        htmlBody: args.htmlBody as string | undefined,
        cc: args.cc as string | undefined,
        bcc: args.bcc as string | undefined,
        isHtml: args.isHtml as boolean | undefined,
        inReplyTo: args.inReplyTo as string | undefined,
      };

      const raw = attachments?.length
        ? await buildRawEmailWithAttachments({ ...emailOpts, attachments })
        : buildRawEmail(emailOpts);

      const res = await gmail.users.messages.send({
        userId: 'me',
        requestBody: {
          raw,
          threadId: args.threadId as string | undefined,
        },
      });
      return JSON.stringify({ id: res.data.id, threadId: res.data.threadId, labelIds: res.data.labelIds });
    }

    case 'draft_email': {
      const attachments = args.attachments as string[] | undefined;
      const emailOpts = {
        to: args.to as string,
        subject: args.subject as string,
        body: args.body as string,
        htmlBody: args.htmlBody as string | undefined,
        cc: args.cc as string | undefined,
        bcc: args.bcc as string | undefined,
        isHtml: args.isHtml as boolean | undefined,
        inReplyTo: args.inReplyTo as string | undefined,
      };

      const raw = attachments?.length
        ? await buildRawEmailWithAttachments({ ...emailOpts, attachments })
        : buildRawEmail(emailOpts);

      const res = await gmail.users.drafts.create({
        userId: 'me',
        requestBody: {
          message: {
            raw,
            threadId: args.threadId as string | undefined,
          },
        },
      });
      return JSON.stringify({ id: res.data.id, messageId: res.data.message?.id });
    }

    case 'read_email': {
      const res = await gmail.users.messages.get({
        userId: 'me',
        id: args.messageId as string,
        format: 'full',
      });
      const msg = res.data;
      const headers = msg.payload?.headers;
      const attachments = extractAttachments(msg.payload?.parts);
      return JSON.stringify({
        id: msg.id,
        threadId: msg.threadId,
        labelIds: msg.labelIds,
        from: getHeader(headers, 'From'),
        to: getHeader(headers, 'To'),
        cc: getHeader(headers, 'Cc'),
        subject: getHeader(headers, 'Subject'),
        date: getHeader(headers, 'Date'),
        messageId: getHeader(headers, 'Message-ID'),
        body: extractBody(msg.payload ?? undefined),
        attachments,
      });
    }

    case 'search_emails': {
      const maxResults = (args.maxResults as number) || 10;
      const list = await gmail.users.messages.list({
        userId: 'me',
        q: args.query as string,
        maxResults,
      });

      if (!list.data.messages?.length) {
        return JSON.stringify({ messages: [], resultSizeEstimate: 0 });
      }

      const messages = await Promise.all(
        list.data.messages.map(async (m) => {
          const full = await gmail.users.messages.get({
            userId: 'me',
            id: m.id!,
            format: 'metadata',
            metadataHeaders: ['From', 'To', 'Subject', 'Date'],
          });
          const headers = full.data.payload?.headers;
          return {
            id: full.data.id,
            threadId: full.data.threadId,
            labelIds: full.data.labelIds,
            from: getHeader(headers, 'From'),
            to: getHeader(headers, 'To'),
            subject: getHeader(headers, 'Subject'),
            date: getHeader(headers, 'Date'),
            snippet: full.data.snippet,
          };
        }),
      );

      return JSON.stringify({ messages, resultSizeEstimate: list.data.resultSizeEstimate });
    }

    case 'modify_email': {
      const res = await gmail.users.messages.modify({
        userId: 'me',
        id: args.messageId as string,
        requestBody: {
          addLabelIds: (args.addLabelIds as string[]) || [],
          removeLabelIds: (args.removeLabelIds as string[]) || [],
        },
      });
      return JSON.stringify({ id: res.data.id, labelIds: res.data.labelIds });
    }

    case 'delete_email': {
      await gmail.users.messages.delete({
        userId: 'me',
        id: args.messageId as string,
      });
      return JSON.stringify({ deleted: true, messageId: args.messageId });
    }

    case 'batch_modify_emails': {
      const allIds = args.messageIds as string[];
      const batchSize = (args.batchSize as number) || BATCH_SIZE;
      const addLabelIds = (args.addLabelIds as string[]) || [];
      const removeLabelIds = (args.removeLabelIds as string[]) || [];
      let successCount = 0;
      const failures: { messageId: string; error: string }[] = [];

      for (const batch of chunk(allIds, batchSize)) {
        try {
          await gmail.users.messages.batchModify({
            userId: 'me',
            requestBody: { ids: batch, addLabelIds, removeLabelIds },
          });
          successCount += batch.length;
        } catch {
          // Retry individually
          for (const id of batch) {
            try {
              await gmail.users.messages.modify({
                userId: 'me',
                id,
                requestBody: { addLabelIds, removeLabelIds },
              });
              successCount++;
            } catch (err: unknown) {
              failures.push({ messageId: id, error: err instanceof Error ? err.message : String(err) });
            }
          }
        }
      }
      return JSON.stringify({ modified: true, successCount, failureCount: failures.length, failures: failures.length ? failures : undefined });
    }

    case 'batch_delete_emails': {
      const allIds = args.messageIds as string[];
      const batchSize = (args.batchSize as number) || BATCH_SIZE;
      let successCount = 0;
      const failures: { messageId: string; error: string }[] = [];

      for (const batch of chunk(allIds, batchSize)) {
        try {
          await gmail.users.messages.batchDelete({
            userId: 'me',
            requestBody: { ids: batch },
          });
          successCount += batch.length;
        } catch {
          // Retry individually
          for (const id of batch) {
            try {
              await gmail.users.messages.delete({ userId: 'me', id });
              successCount++;
            } catch (err: unknown) {
              failures.push({ messageId: id, error: err instanceof Error ? err.message : String(err) });
            }
          }
        }
      }
      return JSON.stringify({ deleted: true, successCount, failureCount: failures.length, failures: failures.length ? failures : undefined });
    }

    // ── Labels ──
    case 'list_email_labels': {
      const res = await gmail.users.labels.list({ userId: 'me' });
      return JSON.stringify({ labels: res.data.labels });
    }

    case 'create_label': {
      const res = await gmail.users.labels.create({
        userId: 'me',
        requestBody: {
          name: args.name as string,
          messageListVisibility: args.messageListVisibility as string | undefined,
          labelListVisibility: args.labelListVisibility as string | undefined,
        },
      });
      return JSON.stringify(res.data);
    }

    case 'update_label': {
      const res = await gmail.users.labels.update({
        userId: 'me',
        id: args.labelId as string,
        requestBody: {
          name: args.name as string | undefined,
          messageListVisibility: args.messageListVisibility as string | undefined,
          labelListVisibility: args.labelListVisibility as string | undefined,
        },
      });
      return JSON.stringify(res.data);
    }

    case 'delete_label': {
      await gmail.users.labels.delete({
        userId: 'me',
        id: args.labelId as string,
      });
      return JSON.stringify({ deleted: true, labelId: args.labelId });
    }

    case 'get_or_create_label': {
      const labelName = args.name as string;
      const listRes = await gmail.users.labels.list({ userId: 'me' });
      const existing = listRes.data.labels?.find(
        l => l.name?.toLowerCase() === labelName.toLowerCase(),
      );
      if (existing) {
        return JSON.stringify(existing);
      }
      const createRes = await gmail.users.labels.create({
        userId: 'me',
        requestBody: { name: labelName },
      });
      return JSON.stringify(createRes.data);
    }

    // ── Filters ──
    case 'create_filter': {
      const res = await gmail.users.settings.filters.create({
        userId: 'me',
        requestBody: {
          criteria: args.criteria as gmail_v1.Schema$FilterCriteria,
          action: args.action as gmail_v1.Schema$FilterAction,
        },
      });
      return JSON.stringify(res.data);
    }

    case 'list_filters': {
      const res = await gmail.users.settings.filters.list({ userId: 'me' });
      return JSON.stringify({ filters: res.data.filter || [] });
    }

    case 'get_filter': {
      const res = await gmail.users.settings.filters.get({
        userId: 'me',
        id: args.filterId as string,
      });
      return JSON.stringify(res.data);
    }

    case 'delete_filter': {
      await gmail.users.settings.filters.delete({
        userId: 'me',
        id: args.filterId as string,
      });
      return JSON.stringify({ deleted: true, filterId: args.filterId });
    }

    // ── Attachments ──
    case 'download_attachment': {
      const res = await gmail.users.messages.attachments.get({
        userId: 'me',
        messageId: args.messageId as string,
        id: args.attachmentId as string,
      });

      const savePath = args.savePath as string | undefined;
      if (savePath && res.data.data) {
        const filename = path.basename((args.filename as string) || 'attachment');
        if (!filename || filename === '.' || filename === '..') {
          throw new Error('Invalid attachment filename');
        }
        const fullPath = path.join(savePath, filename);
        // Gmail returns base64url — convert to standard base64 for file write
        const base64 = res.data.data.replace(/-/g, '+').replace(/_/g, '/');
        fs.mkdirSync(savePath, { recursive: true });
        fs.writeFileSync(fullPath, Buffer.from(base64, 'base64'));
        return JSON.stringify({ saved: true, path: fullPath, size: res.data.size });
      }

      return JSON.stringify({
        attachmentId: args.attachmentId,
        size: res.data.size,
        data: res.data.data,
      });
    }

    // ── Template Filters ──
    case 'create_filter_from_template': {
      const template = args.template as string;
      const value = args.value as string | undefined;
      let criteria: gmail_v1.Schema$FilterCriteria;

      switch (template) {
        case 'fromSender':
          criteria = { from: value };
          break;
        case 'withSubject':
          criteria = { subject: value };
          break;
        case 'withAttachments':
          criteria = { hasAttachment: true };
          break;
        case 'largeEmails':
          criteria = { size: parseInt(value || '0', 10), sizeComparison: 'larger' };
          break;
        case 'containingText':
          criteria = { query: value };
          break;
        case 'mailingList':
          criteria = { query: 'list:' + value };
          break;
        default:
          throw new Error(`Unknown filter template: ${template}`);
      }

      const filterRes = await gmail.users.settings.filters.create({
        userId: 'me',
        requestBody: {
          criteria,
          action: args.action as gmail_v1.Schema$FilterAction,
        },
      });
      return JSON.stringify(filterRes.data);
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}
