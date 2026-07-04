// google-workspace/drive/tools.ts
// Google Drive MCP tools — search, CRUD, sharing & permission management.

import type { drive_v3 } from 'googleapis';
import { Readable } from 'stream';
import fs from 'fs';
import path from 'path';
import dns from 'dns/promises';
import net from 'net';
import axios from 'axios';
import {
  isStructuredQuery,
  buildDriveListParams,
  resolveDriveItem,
  resolveFolderId,
  checkPublicLinkPermission,
  formatPermissionInfo,
  getDriveImageUrl,
  validateShareRole,
  validateShareType,
  validateExpirationTime,
  FOLDER_MIME_TYPE,
} from './helpers.js';

// ============================================================
// Remote fetch guard (SSRF protection)
// ============================================================

// Caps for agent-supplied file_url fetches so a hostile URL can't stream an
// unbounded body or hang the request forever.
const REMOTE_FETCH_TIMEOUT_MS = 30_000;
const REMOTE_FETCH_MAX_BYTES = 50 * 1024 * 1024; // 50 MB

// Reject IPs in private, loopback, link-local, or other non-public ranges so an
// agent-supplied URL can't reach internal services or the cloud metadata endpoint.
function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    return false;
  }
  if (net.isIPv6(ip)) {
    const addr = ip.toLowerCase();
    if (addr === '::1' || addr === '::') return true;
    if (addr.startsWith('fe80')) return true; // link-local
    if (addr.startsWith('fc') || addr.startsWith('fd')) return true; // unique local
    const mapped = addr.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIp(mapped[1]);
    return false;
  }
  return false;
}

// Validate scheme and ensure the host does not resolve to a private/internal
// address before we fetch an agent-supplied URL.
async function assertSafeRemoteUrl(rawUrl: string): Promise<void> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported URL scheme '${parsed.protocol}'. Only http:// and https:// are supported.`);
  }
  const host = parsed.hostname;
  const addresses = net.isIP(host)
    ? [host]
    : (await dns.lookup(host, { all: true })).map(r => r.address);
  if (addresses.length === 0 || addresses.some(isPrivateIp)) {
    throw new Error(`Refusing to fetch URL resolving to a private or internal address: ${host}`);
  }
}

// Max redirect hops to follow before giving up (matches common HTTP client defaults).
const REMOTE_FETCH_MAX_REDIRECTS = 5;

// GET a caller-supplied URL as binary, following redirects manually so that every
// hop is re-validated against the SSRF guard. We keep maxRedirects:0 and handle 3xx
// ourselves: legitimate redirects (Drive share links, CDNs, signed S3/GCS URLs) work,
// while a public host that 30x-es into 169.254.x/127.0.0.1/RFC1918 is still blocked.
async function safeGetWithRedirects(url: string): Promise<import('axios').AxiosResponse<any>> {
  let currentUrl = url;
  for (let hop = 0; hop <= REMOTE_FETCH_MAX_REDIRECTS; hop++) {
    await assertSafeRemoteUrl(currentUrl);
    const resp = await axios.get(currentUrl, {
      responseType: 'arraybuffer',
      maxRedirects: 0, // handled manually below so each hop is SSRF-checked
      timeout: REMOTE_FETCH_TIMEOUT_MS,
      maxContentLength: REMOTE_FETCH_MAX_BYTES,
      maxBodyLength: REMOTE_FETCH_MAX_BYTES,
      // Treat 3xx as a normal response so we can inspect Location instead of throwing.
      validateStatus: (status) => (status >= 200 && status < 300) || (status >= 300 && status < 400),
    });

    if (resp.status < 300 || resp.status >= 400) {
      return resp;
    }

    const location = resp.headers['location'] as string | undefined;
    if (!location) {
      throw new Error(`Redirect response (${resp.status}) with no Location header from ${currentUrl}`);
    }
    // Resolve relative redirects against the current URL before re-validating.
    currentUrl = new URL(location, currentUrl).toString();
  }
  throw new Error(`Too many redirects (>${REMOTE_FETCH_MAX_REDIRECTS}) while fetching ${url}`);
}

// ============================================================
// MIME Type Detection
// ============================================================

const FILE_EXT_MIME_MAP: Record<string, string> = {
  // Images
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.tiff': 'image/tiff',
  '.tif': 'image/tiff',
  // Documents
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.odt': 'application/vnd.oasis.opendocument.text',
  '.ods': 'application/vnd.oasis.opendocument.spreadsheet',
  '.odp': 'application/vnd.oasis.opendocument.presentation',
  '.rtf': 'application/rtf',
  // Text
  '.txt': 'text/plain',
  '.csv': 'text/csv',
  '.tsv': 'text/tab-separated-values',
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.xml': 'application/xml',
  '.json': 'application/json',
  '.yaml': 'application/x-yaml',
  '.yml': 'application/x-yaml',
  // Archives
  '.zip': 'application/zip',
  '.tar': 'application/x-tar',
  '.gz': 'application/gzip',
  '.rar': 'application/vnd.rar',
  '.7z': 'application/x-7z-compressed',
  // Audio
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
  // Video
  '.mp4': 'video/mp4',
  '.avi': 'video/x-msvideo',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
};

function detectMimeFromPath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return FILE_EXT_MIME_MAP[ext] || 'application/octet-stream';
}

// ============================================================
// Tool Definitions
// ============================================================

export const DRIVE_TOOL_DEFINITIONS = [
  {
    name: 'search_drive_files',
    description:
      'Searches for files and folders in Google Drive, including shared drives. Supports structured Drive queries (e.g. name contains, mimeType =) and free-text search.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query - free text or a structured Drive API query.' },
        page_size: { type: 'number', description: 'Max files to return (default 10).', default: 10 },
        drive_id: { type: 'string', description: 'Optional shared-drive ID to scope the search.' },
        include_items_from_all_drives: { type: 'boolean', description: 'Include shared-drive items (default true).', default: true },
        corpora: { type: 'string', description: "Corpus to query: 'user', 'drive', 'domain', or 'allDrives'." },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_drive_file_content',
    description:
      'Retrieves the text content of a Google Drive file. Native Google Docs/Sheets/Slides are exported as text/CSV. Other text files are returned as-is.',
    inputSchema: {
      type: 'object',
      properties: {
        file_id: { type: 'string', description: 'The Drive file ID.' },
      },
      required: ['file_id'],
    },
  },
  {
    name: 'get_drive_file_download_url',
    description:
      'Downloads/exports a Google Drive file. For native Google files: Docs→PDF/DOCX, Sheets→XLSX/CSV/PDF, Slides→PDF/PPTX. Returns file metadata with a direct download link or export info. When save_to is provided, saves the file to the local filesystem.',
    inputSchema: {
      type: 'object',
      properties: {
        file_id: { type: 'string', description: 'The Drive file ID.' },
        export_format: {
          type: 'string',
          description: "Export format for Google native files: 'pdf', 'docx', 'xlsx', 'csv', 'pptx'. Defaults: Docs/Slides→PDF, Sheets→XLSX.",
        },
        save_to: { type: 'string', description: 'Local directory path to save the downloaded file. Directory will be created if it does not exist.' },
      },
      required: ['file_id'],
    },
  },
  {
    name: 'import_to_google_doc',
    description:
      'Imports content (Markdown, DOCX, TXT, HTML, RTF, ODT) into a native Google Doc with automatic format conversion preserving headings, lists, bold, italic, etc.',
    inputSchema: {
      type: 'object',
      properties: {
        file_name: { type: 'string', description: 'Name for the new Google Doc (extension will be stripped).' },
        content: { type: 'string', description: 'Text content to import (for MD, TXT, HTML formats).' },
        file_path: { type: 'string', description: 'Local file path to import (e.g. DOCX, ODT, RTF, HTML).' },
        file_url: { type: 'string', description: 'URL to fetch file from (http:// or https://).' },
        source_format: {
          type: 'string',
          description: "Source format hint: 'md', 'markdown', 'docx', 'txt', 'html', 'rtf', 'odt'. Auto-detected from file_name, file_path, or file_url if not provided.",
        },
        folder_id: { type: 'string', description: "Parent folder ID (default 'root').", default: 'root' },
      },
      required: ['file_name'],
    },
  },
  {
    name: 'list_drive_items',
    description:
      'Lists files and folders inside a given Drive folder, supporting shared drives.',
    inputSchema: {
      type: 'object',
      properties: {
        folder_id: { type: 'string', description: "Folder ID (default 'root').", default: 'root' },
        page_size: { type: 'number', description: 'Max items to return (default 100).', default: 100 },
        drive_id: { type: 'string', description: 'Optional shared-drive ID.' },
        include_items_from_all_drives: { type: 'boolean', default: true },
        corpora: { type: 'string' },
      },
    },
  },
  {
    name: 'create_drive_folder',
    description: 'Creates a new folder in Google Drive.',
    inputSchema: {
      type: 'object',
      properties: {
        folder_name: { type: 'string', description: 'Name of the new folder.' },
        parent_folder_id: { type: 'string', description: "Parent folder ID (default 'root').", default: 'root' },
      },
      required: ['folder_name'],
    },
  },
  {
    name: 'create_drive_file',
    description:
      'Creates a new file in Google Drive. Accepts direct text content, a local file path, or a URL to fetch content from.',
    inputSchema: {
      type: 'object',
      properties: {
        file_name: { type: 'string', description: 'Name of the new file.' },
        content: { type: 'string', description: 'Text content for the file.' },
        file_path: { type: 'string', description: 'Absolute local file path to upload. MIME type is auto-detected from extension.' },
        file_url: { type: 'string', description: 'URL to fetch file content from (http:// or https://). MIME type is inferred from Content-Type header.' },
        folder_id: { type: 'string', description: "Parent folder ID (default 'root').", default: 'root' },
        mime_type: { type: 'string', description: "MIME type (default 'text/plain' for text, auto-detected for file_path/file_url).", default: 'text/plain' },
      },
      required: ['file_name'],
    },
  },
  {
    name: 'update_drive_file',
    description:
      'Updates metadata of a Google Drive file - rename, move, star, trash, set properties, etc.',
    inputSchema: {
      type: 'object',
      properties: {
        file_id: { type: 'string', description: 'File ID to update.' },
        name: { type: 'string', description: 'New name.' },
        description: { type: 'string', description: 'New description.' },
        mime_type: { type: 'string', description: 'New MIME type.' },
        add_parents: { type: 'string', description: 'Comma-separated folder IDs to add as parents.' },
        remove_parents: { type: 'string', description: 'Comma-separated folder IDs to remove from parents.' },
        starred: { type: 'boolean' },
        trashed: { type: 'boolean' },
        writers_can_share: { type: 'boolean' },
        copy_requires_writer_permission: { type: 'boolean' },
        properties: { type: 'object', description: 'Custom key-value properties.' },
      },
      required: ['file_id'],
    },
  },
  {
    name: 'copy_drive_file',
    description: 'Creates a copy of an existing Google Drive file.',
    inputSchema: {
      type: 'object',
      properties: {
        file_id: { type: 'string', description: 'File ID to copy.' },
        new_name: { type: 'string', description: 'Name for the copy (default "Copy of …").' },
        parent_folder_id: { type: 'string', description: "Destination folder (default 'root').", default: 'root' },
      },
      required: ['file_id'],
    },
  },
  {
    name: 'get_drive_file_permissions',
    description:
      'Gets detailed metadata and sharing permissions for a Drive file.',
    inputSchema: {
      type: 'object',
      properties: {
        file_id: { type: 'string', description: 'File ID.' },
      },
      required: ['file_id'],
    },
  },
  {
    name: 'check_drive_file_public_access',
    description:
      'Searches for a file by name and checks if it has public link sharing enabled.',
    inputSchema: {
      type: 'object',
      properties: {
        file_name: { type: 'string', description: 'Name of the file to check.' },
      },
      required: ['file_name'],
    },
  },
  {
    name: 'get_drive_shareable_link',
    description: 'Gets the shareable link and current permissions for a Drive file or folder.',
    inputSchema: {
      type: 'object',
      properties: {
        file_id: { type: 'string', description: 'File or folder ID.' },
      },
      required: ['file_id'],
    },
  },
  {
    name: 'share_drive_file',
    description:
      'Shares a Drive file/folder with a user, group, domain, or anyone with the link.',
    inputSchema: {
      type: 'object',
      properties: {
        file_id: { type: 'string', description: 'File or folder ID.' },
        share_with: { type: 'string', description: "Email, domain, or omit for 'anyone'." },
        role: { type: 'string', description: "'reader', 'commenter', or 'writer' (default 'reader').", default: 'reader' },
        share_type: { type: 'string', description: "'user', 'group', 'domain', or 'anyone' (default 'user').", default: 'user' },
        send_notification: { type: 'boolean', description: 'Send notification email (default true).', default: true },
        email_message: { type: 'string', description: 'Custom message for the notification.' },
        expiration_time: { type: 'string', description: 'Expiration in RFC 3339 format.' },
        allow_file_discovery: { type: 'boolean', description: 'Whether file can be found via search (domain/anyone shares).' },
      },
      required: ['file_id'],
    },
  },
  {
    name: 'batch_share_drive_file',
    description:
      'Shares a Drive file/folder with multiple recipients in one operation.',
    inputSchema: {
      type: 'object',
      properties: {
        file_id: { type: 'string', description: 'File or folder ID.' },
        recipients: {
          type: 'array',
          description: 'List of recipients - each with email/domain, role, optional share_type & expiration_time.',
          items: {
            type: 'object',
            properties: {
              email: { type: 'string' },
              domain: { type: 'string' },
              role: { type: 'string', default: 'reader' },
              share_type: { type: 'string', default: 'user' },
              expiration_time: { type: 'string' },
            },
          },
        },
        send_notification: { type: 'boolean', default: true },
        email_message: { type: 'string' },
      },
      required: ['file_id', 'recipients'],
    },
  },
  {
    name: 'update_drive_permission',
    description: 'Updates an existing permission on a Drive file (change role or expiration).',
    inputSchema: {
      type: 'object',
      properties: {
        file_id: { type: 'string' },
        permission_id: { type: 'string', description: 'Permission ID (from get_drive_file_permissions).' },
        role: { type: 'string', description: "'reader', 'commenter', or 'writer'." },
        expiration_time: { type: 'string', description: 'RFC 3339 format.' },
      },
      required: ['file_id', 'permission_id'],
    },
  },
  {
    name: 'remove_drive_permission',
    description: 'Removes a permission from a Drive file, revoking access.',
    inputSchema: {
      type: 'object',
      properties: {
        file_id: { type: 'string' },
        permission_id: { type: 'string', description: 'Permission ID to remove.' },
      },
      required: ['file_id', 'permission_id'],
    },
  },
  {
    name: 'transfer_drive_ownership',
    description:
      'Transfers ownership of a Drive file to another user. Irreversible - current owner becomes editor.',
    inputSchema: {
      type: 'object',
      properties: {
        file_id: { type: 'string' },
        new_owner_email: { type: 'string', description: 'Email of the new owner.' },
        move_to_new_owners_root: { type: 'boolean', description: "Move file to new owner's My Drive root.", default: false },
      },
      required: ['file_id', 'new_owner_email'],
    },
  },
  {
    name: 'set_drive_file_permissions',
    description:
      'High-level tool to toggle "anyone with the link" access and file-level sharing settings.',
    inputSchema: {
      type: 'object',
      properties: {
        file_id: { type: 'string' },
        link_sharing: {
          type: 'string',
          description: "'off', 'reader', 'commenter', or 'writer' - controls anyone-with-link access.",
        },
        writers_can_share: { type: 'boolean', description: 'Whether editors can change permissions.' },
        copy_requires_writer_permission: { type: 'boolean', description: 'Prevent viewers from copying/printing/downloading.' },
      },
      required: ['file_id'],
    },
  },
];

// ============================================================
// Tool Handlers
// ============================================================

type Args = Record<string, unknown>;

async function searchDriveFiles(drive: drive_v3.Drive, args: Args): Promise<string> {
  const query = args.query as string;
  const pageSize = (args.page_size as number) || 10;
  const driveId = args.drive_id as string | undefined;
  const includeAll = (args.include_items_from_all_drives as boolean) ?? true;
  const corpora = args.corpora as string | undefined;

  const finalQuery = isStructuredQuery(query)
    ? query
    : `fullText contains '${query.replace(/'/g, "\\'")}'`;

  const params = buildDriveListParams({ query: finalQuery, pageSize, driveId, includeItemsFromAllDrives: includeAll, corpora });
  const res = await drive.files.list(params);
  const files = res.data.files || [];
  if (!files.length) return `No files found for '${query}'.`;

  const lines = [`Found ${files.length} file(s) matching '${query}':`];
  for (const f of files) {
    const size = f.size ? `, Size: ${f.size}` : '';
    lines.push(`- Name: "${f.name}" (ID: ${f.id}, Type: ${f.mimeType}${size}, Modified: ${f.modifiedTime ?? 'N/A'}) Link: ${f.webViewLink ?? '#'}`);
  }
  return lines.join('\n');
}

async function getDriveFileContent(drive: drive_v3.Drive, args: Args): Promise<string> {
  const fileId = args.file_id as string;

  const { id, metadata } = await resolveDriveItem(drive, fileId, 'name, webViewLink');
  const mimeType = metadata.mimeType || '';
  const fileName = metadata.name || 'Unknown File';

  const exportMap: Record<string, string> = {
    'application/vnd.google-apps.document': 'text/plain',
    'application/vnd.google-apps.spreadsheet': 'text/csv',
    'application/vnd.google-apps.presentation': 'text/plain',
  };
  const exportMime = exportMap[mimeType];

  let bodyText: string;
  try {
    if (exportMime) {
      const res = await drive.files.export({ fileId: id, mimeType: exportMime }, { responseType: 'text' });
      bodyText = res.data as string;
    } else {
      const res = await drive.files.get({ fileId: id, alt: 'media', supportsAllDrives: true }, { responseType: 'text' });
      bodyText = res.data as string;
    }
  } catch {
    bodyText = `[Could not retrieve content for mimeType '${mimeType}']`;
  }

  const header = `File: "${fileName}" (ID: ${id}, Type: ${mimeType})\nLink: ${metadata.webViewLink ?? '#'}\n\n--- CONTENT ---\n`;
  return header + bodyText;
}

// Google native MIME types
const GOOGLE_DOCS_NATIVE = 'application/vnd.google-apps.document';
const GOOGLE_SHEETS_NATIVE = 'application/vnd.google-apps.spreadsheet';
const GOOGLE_SLIDES_NATIVE = 'application/vnd.google-apps.presentation';

// Import format mapping (file extension → source MIME type for Google Docs conversion)
const GOOGLE_DOCS_IMPORT_FORMATS: Record<string, string> = {
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.txt': 'text/plain',
  '.text': 'text/plain',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.doc': 'application/msword',
  '.rtf': 'application/rtf',
  '.odt': 'application/vnd.oasis.opendocument.text',
};



function stripExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

function getExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot).toLowerCase() : '';
}

function detectSourceFormat(fileName: string, content?: string): string {
  const ext = getExtension(fileName);
  if (ext && GOOGLE_DOCS_IMPORT_FORMATS[ext]) return GOOGLE_DOCS_IMPORT_FORMATS[ext];
  // Heuristic: if content looks like markdown, use markdown
  if (content && (content.startsWith('#') || content.includes('```') || content.includes('**'))) return 'text/markdown';
  return 'text/plain';
}

async function getDriveFileDownloadUrl(drive: drive_v3.Drive, args: Args): Promise<string> {
  const fileId = args.file_id as string;
  const exportFormat = args.export_format as string | undefined;
  const saveTo = args.save_to as string | undefined;

  const { id, metadata } = await resolveDriveItem(drive, fileId, 'name, webViewLink, mimeType');
  const mimeType = metadata.mimeType || '';
  const fileName = metadata.name || 'Unknown File';
  const baseName = stripExtension(fileName);

  // Determine export format for Google native files
  let exportMimeType: string | undefined;
  let outputMimeType = mimeType;
  let outputFileName = fileName;

  if (mimeType === GOOGLE_DOCS_NATIVE) {
    // Google Docs → PDF (default) or DOCX
    if (exportFormat === 'docx') {
      exportMimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      outputFileName = `${baseName}.docx`;
    } else {
      exportMimeType = 'application/pdf';
      outputFileName = `${baseName}.pdf`;
    }
    outputMimeType = exportMimeType;

  } else if (mimeType === GOOGLE_SHEETS_NATIVE) {
    // Google Sheets → XLSX (default), CSV, or PDF
    if (exportFormat === 'csv') {
      exportMimeType = 'text/csv';
      outputFileName = `${baseName}.csv`;
    } else if (exportFormat === 'pdf') {
      exportMimeType = 'application/pdf';
      outputFileName = `${baseName}.pdf`;
    } else {
      exportMimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      outputFileName = `${baseName}.xlsx`;
    }
    outputMimeType = exportMimeType;

  } else if (mimeType === GOOGLE_SLIDES_NATIVE) {
    // Google Slides → PDF (default) or PPTX
    if (exportFormat === 'pptx') {
      exportMimeType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
      outputFileName = `${baseName}.pptx`;
    } else {
      exportMimeType = 'application/pdf';
      outputFileName = `${baseName}.pdf`;
    }
    outputMimeType = exportMimeType;
  }

  // Download the file content
  let fileContentBuffer: Buffer;

  if (exportMimeType) {
    // Native Google file — export to the target format
    const res = await drive.files.export(
      { fileId: id, mimeType: exportMimeType },
      { responseType: 'arraybuffer' },
    );
    fileContentBuffer = Buffer.from(res.data as ArrayBuffer);
  } else {
    // Non-native file — download the original
    const res = await drive.files.get(
      { fileId: id, alt: 'media', supportsAllDrives: true },
      { responseType: 'arraybuffer' },
    );
    fileContentBuffer = Buffer.from(res.data as ArrayBuffer);
  }

  const sizeBytes = fileContentBuffer.length;
  const sizeKB = (sizeBytes / 1024).toFixed(1);

  // Save to local filesystem if save_to is provided
  if (saveTo) {
    fs.mkdirSync(saveTo, { recursive: true });
    const destPath = path.join(saveTo, outputFileName);
    fs.writeFileSync(destPath, fileContentBuffer);

    const out = [
      'File downloaded successfully!',
      `File: ${fileName}`,
      `File ID: ${id}`,
      `Size: ${sizeKB} KB (${sizeBytes} bytes)`,
      `MIME Type: ${outputMimeType}`,
      `Saved to: ${destPath}`,
    ];
    if (exportMimeType) {
      out.push('', `Note: Google native file exported to ${outputMimeType} format.`);
    }
    out.push('', `View link: ${metadata.webViewLink ?? 'N/A'}`);
    return out.join('\n');
  }

  // No save_to — return file info and download metadata
  const out = [
    'File downloaded successfully!',
    `File: ${fileName}`,
    `File ID: ${id}`,
    `Size: ${sizeKB} KB (${sizeBytes} bytes)`,
    `MIME Type: ${outputMimeType}`,
  ];

  if (exportMimeType) {
    out.push('', `Note: Google native file exported to ${outputMimeType} format.`);
    out.push(`Output filename: ${outputFileName}`);
  }

  out.push('', `View link: ${metadata.webViewLink ?? 'N/A'}`);

  // Include direct download link for non-native files
  if (!exportMimeType) {
    const fileRes = await drive.files.get({
      fileId: id,
      fields: 'webContentLink',
      supportsAllDrives: true,
    });
    if (fileRes.data.webContentLink) {
      out.push(`Direct download link: ${fileRes.data.webContentLink}`);
    }
  }

  return out.join('\n');
}

async function importToGoogleDoc(drive: drive_v3.Drive, args: Args): Promise<string> {
  const fileName = args.file_name as string;
  const content = args.content as string | undefined;
  const filePath = args.file_path as string | undefined;
  const fileUrl = args.file_url as string | undefined;
  const sourceFormat = args.source_format as string | undefined;
  const folderId = (args.folder_id as string) || 'root';

  // Validate: exactly one source must be provided
  const sourceCount = [content, filePath, fileUrl].filter(x => x != null).length;
  if (sourceCount === 0) {
    throw new Error("You must provide one of: 'content', 'file_path', or 'file_url'.");
  }
  if (sourceCount > 1) {
    throw new Error("Provide only one of: 'content', 'file_path', or 'file_url'.");
  }

  // Resolve source MIME type
  let sourceMimeType: string;
  if (sourceFormat) {
    const fmtKey = '.' + sourceFormat.toLowerCase().replace(/^\./, '');
    if (!GOOGLE_DOCS_IMPORT_FORMATS[fmtKey]) {
      const supported = Object.keys(GOOGLE_DOCS_IMPORT_FORMATS).map(k => k.slice(1)).join(', ');
      throw new Error(`Unsupported source_format: '${sourceFormat}'. Supported: ${supported}`);
    }
    sourceMimeType = GOOGLE_DOCS_IMPORT_FORMATS[fmtKey];
  } else {
    // Auto-detect from file_path, file_url, or file_name (in that order)
    const detectionName = filePath || fileUrl || fileName;
    sourceMimeType = detectSourceFormat(detectionName, content);
  }

  // Load file data from the chosen source
  let fileData: Buffer;

  if (content != null) {
    fileData = Buffer.from(content, 'utf-8');

  } else if (filePath != null) {
    if (!fs.existsSync(filePath)) {
      throw new Error(`File not found: ${filePath}`);
    }
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) {
      throw new Error(`Path is not a file: ${filePath}`);
    }
    fileData = fs.readFileSync(filePath);

    // Re-detect from actual file path if source_format wasn't specified
    if (!sourceFormat) {
      const ext = path.extname(filePath).toLowerCase();
      if (ext && GOOGLE_DOCS_IMPORT_FORMATS[ext]) {
        sourceMimeType = GOOGLE_DOCS_IMPORT_FORMATS[ext];
      }
    }

  } else {
    // file_url
    const resp = await safeGetWithRedirects(fileUrl!);
    fileData = Buffer.from(resp.data);

    // Re-detect from URL path if source_format wasn't specified
    if (!sourceFormat) {
      sourceMimeType = detectSourceFormat(fileUrl!);
    }
  }

  // Clean up file name (strip extension since it becomes a Google Doc)
  const docName = stripExtension(fileName) || fileName;
  const resolvedFolder = await resolveFolderId(drive, folderId);

  // Upload with conversion to Google Docs
  const res = await drive.files.create({
    requestBody: {
      name: docName,
      parents: [resolvedFolder],
      mimeType: GOOGLE_DOCS_NATIVE, // Target = native Google Docs
    },
    media: {
      mimeType: sourceMimeType, // Source format
      body: Readable.from(fileData),
    },
    fields: 'id, name, webViewLink, mimeType',
    supportsAllDrives: true,
  });

  const created = res.data;
  const resultMime = created.mimeType || 'unknown';
  let warning = '';
  if (resultMime !== GOOGLE_DOCS_NATIVE) {
    warning = `\n   Warning: Conversion may have failed. Expected ${GOOGLE_DOCS_NATIVE}, got ${resultMime}`;
  }

  return [
    `Successfully imported '${docName}' as Google Doc`,
    `   Document ID: ${created.id}`,
    `   Source format: ${sourceMimeType}`,
    `   Folder: ${folderId}`,
    `   Link: ${created.webViewLink ?? 'N/A'}`,
    warning,
  ].filter(Boolean).join('\n');
}

async function listDriveItems(drive: drive_v3.Drive, args: Args): Promise<string> {
  const folderId = (args.folder_id as string) || 'root';
  const pageSize = (args.page_size as number) || 100;
  const driveId = args.drive_id as string | undefined;
  const includeAll = (args.include_items_from_all_drives as boolean) ?? true;
  const corpora = args.corpora as string | undefined;

  const resolvedFolderId = await resolveFolderId(drive, folderId);
  const query = `'${resolvedFolderId}' in parents and trashed=false`;
  const params = buildDriveListParams({ query, pageSize, driveId, includeItemsFromAllDrives: includeAll, corpora });
  const res = await drive.files.list(params);
  const files = res.data.files || [];
  if (!files.length) return `No items found in folder '${folderId}'.`;

  const lines = [`Found ${files.length} item(s) in folder '${folderId}':`];
  for (const f of files) {
    const size = f.size ? `, Size: ${f.size}` : '';
    lines.push(`- Name: "${f.name}" (ID: ${f.id}, Type: ${f.mimeType}${size}, Modified: ${f.modifiedTime ?? 'N/A'}) Link: ${f.webViewLink ?? '#'}`);
  }
  return lines.join('\n');
}

async function createDriveFolder(drive: drive_v3.Drive, args: Args): Promise<string> {
  const folderName = args.folder_name as string;
  const parentId = (args.parent_folder_id as string) || 'root';

  const resolvedParent = await resolveFolderId(drive, parentId);
  const res = await drive.files.create({
    requestBody: { name: folderName, parents: [resolvedParent], mimeType: FOLDER_MIME_TYPE },
    fields: 'id, name, webViewLink',
    supportsAllDrives: true,
  });
  const f = res.data;
  return `Successfully created folder '${f.name}' (ID: ${f.id}) in folder '${parentId}'. Link: ${f.webViewLink ?? '#'}`;
}

async function createDriveFile(drive: drive_v3.Drive, args: Args): Promise<string> {
  const fileName = args.file_name as string;
  const content = args.content as string | undefined;
  const filePath = args.file_path as string | undefined;
  const fileUrl = args.file_url as string | undefined;
  const folderId = (args.folder_id as string) || 'root';
  let mimeType = (args.mime_type as string) || 'text/plain';

  if (mimeType === FOLDER_MIME_TYPE) {
    return createDriveFolder(drive, { folder_name: fileName, parent_folder_id: folderId });
  }

  // Validate: need at least one source of content
  if (content == null && !filePath && !fileUrl) {
    throw new Error("You must provide one of: 'content', 'file_path', or 'file_url'.");
  }

  const resolvedFolder = await resolveFolderId(drive, folderId);
  let fileData: Buffer;

  // Priority: file_url > file_path > content (matching reference behavior)
  if (fileUrl) {
    // Fetch from URL (follows redirects, re-validating each hop against the SSRF guard)
    const resp = await safeGetWithRedirects(fileUrl);

    fileData = Buffer.from(resp.data);

    // Use Content-Type from response if caller didn't explicitly set mime_type
    const contentType = resp.headers['content-type'] as string | undefined;
    if (contentType && contentType !== 'application/octet-stream' && args.mime_type === undefined) {
      mimeType = contentType.split(';')[0].trim();
    }

  } else if (filePath) {
    // Read from local filesystem
    if (!fs.existsSync(filePath)) {
      throw new Error(`File not found: ${filePath}`);
    }
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) {
      throw new Error(`Path is not a file: ${filePath}`);
    }

    fileData = fs.readFileSync(filePath);

    // Auto-detect MIME from extension if caller didn't explicitly set mime_type
    if (args.mime_type === undefined) {
      mimeType = detectMimeFromPath(filePath);
    }

  } else {
    // Text content
    fileData = Buffer.from(content ?? '', 'utf-8');
  }

  const media = { mimeType, body: Readable.from(fileData) };

  const res = await drive.files.create({
    requestBody: { name: fileName, parents: [resolvedFolder], mimeType },
    media,
    fields: 'id, name, webViewLink',
    supportsAllDrives: true,
  });
  const f = res.data;
  return `Successfully created file '${f.name}' (ID: ${f.id}) in folder '${folderId}'. Link: ${f.webViewLink ?? 'N/A'}`;
}

async function updateDriveFile(drive: drive_v3.Drive, args: Args): Promise<string> {
  const fileId = args.file_id as string;
  const extraFields = 'name, description, mimeType, parents, starred, trashed, webViewLink, writersCanShare, copyRequiresWriterPermission, properties';
  const { id, metadata: current } = await resolveDriveItem(drive, fileId, extraFields);

  const body: Record<string, unknown> = {};
  if (args.name !== undefined) body.name = args.name;
  if (args.description !== undefined) body.description = args.description;
  if (args.mime_type !== undefined) body.mimeType = args.mime_type;
  if (args.starred !== undefined) body.starred = args.starred;
  if (args.trashed !== undefined) body.trashed = args.trashed;
  if (args.writers_can_share !== undefined) body.writersCanShare = args.writers_can_share;
  if (args.copy_requires_writer_permission !== undefined) body.copyRequiresWriterPermission = args.copy_requires_writer_permission;
  if (args.properties !== undefined) body.properties = args.properties;

  // Resolve parent folder arguments
  const resolveParents = async (arg: unknown): Promise<string | undefined> => {
    if (!arg) return undefined;
    const ids = (arg as string).split(',').map(s => s.trim()).filter(Boolean);
    const resolved = await Promise.all(ids.map(p => resolveFolderId(drive, p)));
    return resolved.join(',');
  };
  const addParents = await resolveParents(args.add_parents);
  const removeParents = await resolveParents(args.remove_parents);

  const updateParams: drive_v3.Params$Resource$Files$Update = {
    fileId: id,
    supportsAllDrives: true,
    fields: 'id, name, description, mimeType, parents, starred, trashed, webViewLink, writersCanShare, copyRequiresWriterPermission, properties',
    requestBody: Object.keys(body).length ? body : undefined,
  };
  if (addParents) updateParams.addParents = addParents;
  if (removeParents) updateParams.removeParents = removeParents;

  const res = await drive.files.update(updateParams);
  const updated = res.data;

  const out = [`Successfully updated file: ${updated.name}`, `   File ID: ${id}`];
  const changes: string[] = [];
  if (args.name !== undefined && args.name !== current.name) changes.push(`   - Name: '${current.name}' -> '${args.name}'`);
  if (args.add_parents) changes.push(`   - Added to folder(s): ${args.add_parents}`);
  if (args.remove_parents) changes.push(`   - Removed from folder(s): ${args.remove_parents}`);
  if (args.starred !== undefined && args.starred !== current.starred) changes.push(`   - File ${args.starred ? 'starred' : 'unstarred'}`);
  if (args.trashed !== undefined && args.trashed !== current.trashed) changes.push(`   - File ${args.trashed ? 'moved to trash' : 'restored from trash'}`);

  if (changes.length) { out.push('', 'Changes applied:'); out.push(...changes); } else { out.push('   (No changes were made)'); }
  out.push('', `View file: ${updated.webViewLink ?? '#'}`);
  return out.join('\n');
}

async function copyDriveFile(drive: drive_v3.Drive, args: Args): Promise<string> {
  const fileId = args.file_id as string;
  const newName = args.new_name as string | undefined;
  const parentFolderId = (args.parent_folder_id as string) || 'root';

  const { id, metadata } = await resolveDriveItem(drive, fileId, 'name, webViewLink, mimeType');
  const originalName = metadata.name || 'Unknown File';

  const resolvedFolder = await resolveFolderId(drive, parentFolderId);
  const copyBody: drive_v3.Schema$File = { name: newName || `Copy of ${originalName}` };
  if (resolvedFolder !== 'root') copyBody.parents = [resolvedFolder];

  const res = await drive.files.copy({
    fileId: id,
    requestBody: copyBody,
    supportsAllDrives: true,
    fields: 'id, name, webViewLink, mimeType, parents',
  });
  const copied = res.data;

  return [
    `Successfully copied '${originalName}'`,
    '',
    `Original file ID: ${id}`,
    `New file ID: ${copied.id}`,
    `New file name: ${copied.name}`,
    `File type: ${copied.mimeType}`,
    `Location: ${parentFolderId}`,
    '',
    `View copied file: ${copied.webViewLink ?? 'N/A'}`,
  ].join('\n');
}

async function getDriveFilePermissions(drive: drive_v3.Drive, args: Args): Promise<string> {
  const fileId = args.file_id as string;
  const { id } = await resolveDriveItem(drive, fileId);

  const res = await drive.files.get({
    fileId: id,
    fields: 'id, name, mimeType, size, modifiedTime, owners, permissions(id, type, role, emailAddress, domain, expirationTime, permissionDetails), webViewLink, webContentLink, shared, sharingUser, viewersCanCopyContent',
    supportsAllDrives: true,
  });
  const fm = res.data;

  const out: string[] = [
    `File: ${fm.name ?? 'Unknown'}`,
    `ID: ${id}`,
    `Type: ${fm.mimeType ?? 'Unknown'}`,
    `Size: ${fm.size ?? 'N/A'} bytes`,
    `Modified: ${fm.modifiedTime ?? 'N/A'}`,
    '',
    'Sharing Status:',
    `  Shared: ${fm.shared ?? false}`,
  ];

  const sharingUser = fm.sharingUser as { displayName?: string; emailAddress?: string } | undefined;
  if (sharingUser) out.push(`  Shared by: ${sharingUser.displayName ?? 'Unknown'} (${sharingUser.emailAddress ?? 'Unknown'})`);

  const perms = (fm.permissions || []) as drive_v3.Schema$Permission[];
  if (perms.length) {
    out.push(`  Number of permissions: ${perms.length}`, '  Permissions:');
    for (const p of perms) out.push(`    - ${formatPermissionInfo(p)}`);
  } else {
    out.push('  No additional permissions (private file)');
  }

  out.push('', 'URLs:', `  View Link: ${fm.webViewLink ?? 'N/A'}`);
  if (fm.webContentLink) out.push(`  Direct Download Link: ${fm.webContentLink}`);

  const hasPublic = checkPublicLinkPermission(perms);
  out.push('', hasPublic
    ? 'This file is shared with "Anyone with the link" - it can be inserted into Google Docs'
    : 'This file is NOT shared with "Anyone with the link"\n   To fix: Right-click → Share → Anyone with the link → Viewer');

  return out.join('\n');
}

async function checkDriveFilePublicAccess(drive: drive_v3.Drive, args: Args): Promise<string> {
  const fileName = args.file_name as string;
  const escaped = fileName.replace(/'/g, "\\'");
  const listRes = await drive.files.list({
    q: `name = '${escaped}'`,
    pageSize: 10,
    fields: 'files(id, name, mimeType, webViewLink)',
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });
  const files = listRes.data.files || [];
  if (!files.length) return `No file found with name '${fileName}'`;

  const out: string[] = [];
  if (files.length > 1) {
    out.push(`Found ${files.length} files with name '${fileName}':`);
    for (const f of files) out.push(`  - ${f.name} (ID: ${f.id})`);
    out.push('', 'Checking the first file...', '');
  }

  const { id } = await resolveDriveItem(drive, files[0].id!);
  const metaRes = await drive.files.get({
    fileId: id,
    fields: 'id, name, mimeType, permissions, webViewLink, webContentLink, shared',
    supportsAllDrives: true,
  });
  const fm = metaRes.data;
  const perms = (fm.permissions || []) as drive_v3.Schema$Permission[];
  const hasPublic = checkPublicLinkPermission(perms);

  out.push(`File: ${fm.name}`, `ID: ${id}`, `Type: ${fm.mimeType}`, `Shared: ${fm.shared ?? false}`, '');
  if (hasPublic) {
    out.push('PUBLIC ACCESS ENABLED - this file can be inserted into Google Docs', `Use with insert_doc_image_url: ${getDriveImageUrl(id)}`);
  } else {
    out.push('NO PUBLIC ACCESS - cannot insert into Google Docs', "Fix: Drive → Share → 'Anyone with the link' → 'Viewer'");
  }
  return out.join('\n');
}

async function getDriveShareableLink(drive: drive_v3.Drive, args: Args): Promise<string> {
  const fileId = args.file_id as string;
  const { id } = await resolveDriveItem(drive, fileId);

  const res = await drive.files.get({
    fileId: id,
    fields: 'id, name, mimeType, webViewLink, webContentLink, shared, permissions(id, type, role, emailAddress, domain, expirationTime)',
    supportsAllDrives: true,
  });
  const fm = res.data;

  const out = [
    `File: ${fm.name ?? 'Unknown'}`,
    `ID: ${id}`,
    `Type: ${fm.mimeType ?? 'Unknown'}`,
    `Shared: ${fm.shared ?? false}`,
    '',
    'Links:',
    `  View: ${fm.webViewLink ?? 'N/A'}`,
  ];
  if (fm.webContentLink) out.push(`  Download: ${fm.webContentLink}`);

  const perms = (fm.permissions || []) as drive_v3.Schema$Permission[];
  if (perms.length) {
    out.push('', 'Current permissions:');
    for (const p of perms) out.push(`  - ${formatPermissionInfo(p)}`);
  }
  return out.join('\n');
}

async function shareDriveFile(drive: drive_v3.Drive, args: Args): Promise<string> {
  const fileId = args.file_id as string;
  const shareWith = args.share_with as string | undefined;
  const role = (args.role as string) || 'reader';
  const shareType = (args.share_type as string) || 'user';
  const sendNotification = (args.send_notification as boolean) ?? true;
  const emailMessage = args.email_message as string | undefined;
  const expirationTime = args.expiration_time as string | undefined;
  const allowFileDiscovery = args.allow_file_discovery as boolean | undefined;

  validateShareRole(role);
  validateShareType(shareType);

  if ((shareType === 'user' || shareType === 'group') && !shareWith) throw new Error(`share_with is required for share_type '${shareType}'`);
  if (shareType === 'domain' && !shareWith) throw new Error("share_with (domain name) is required for share_type 'domain'");

  const { id, metadata } = await resolveDriveItem(drive, fileId, 'name, webViewLink');

  const permBody: drive_v3.Schema$Permission = { type: shareType, role };
  if (shareType === 'user' || shareType === 'group') permBody.emailAddress = shareWith;
  else if (shareType === 'domain') permBody.domain = shareWith;
  if (expirationTime) { validateExpirationTime(expirationTime); permBody.expirationTime = expirationTime; }
  if ((shareType === 'domain' || shareType === 'anyone') && allowFileDiscovery !== undefined) permBody.allowFileDiscovery = allowFileDiscovery;

  const createParams: drive_v3.Params$Resource$Permissions$Create = {
    fileId: id,
    requestBody: permBody,
    supportsAllDrives: true,
    fields: 'id, type, role, emailAddress, domain, expirationTime',
  };
  if (shareType === 'user' || shareType === 'group') {
    createParams.sendNotificationEmail = sendNotification;
    if (emailMessage) createParams.emailMessage = emailMessage;
  }

  const res = await drive.permissions.create(createParams);

  return [
    `Successfully shared '${metadata.name ?? 'Unknown'}'`,
    '',
    'Permission created:',
    `  - ${formatPermissionInfo(res.data)}`,
    '',
    `View link: ${metadata.webViewLink ?? 'N/A'}`,
  ].join('\n');
}

async function batchShareDriveFile(drive: drive_v3.Drive, args: Args): Promise<string> {
  const fileId = args.file_id as string;
  const recipients = args.recipients as Array<Record<string, unknown>>;
  const sendNotification = (args.send_notification as boolean) ?? true;
  const emailMessage = args.email_message as string | undefined;

  const { id, metadata } = await resolveDriveItem(drive, fileId, 'name, webViewLink');
  if (!recipients?.length) throw new Error('recipients list cannot be empty');

  const results: string[] = [];
  let successCount = 0;
  let failureCount = 0;

  for (const r of recipients) {
    const st = (r.share_type as string) || 'user';
    const identifier = st === 'domain' ? (r.domain as string) : (r.email as string);
    if (!identifier) { results.push(`  - Skipped: missing ${st === 'domain' ? 'domain' : 'email'}`); failureCount++; continue; }

    const rl = (r.role as string) || 'reader';
    try { validateShareRole(rl); } catch (e) { results.push(`  - ${identifier}: Failed - ${(e as Error).message}`); failureCount++; continue; }
    try { validateShareType(st); } catch (e) { results.push(`  - ${identifier}: Failed - ${(e as Error).message}`); failureCount++; continue; }

    const permBody: drive_v3.Schema$Permission = { type: st, role: rl };
    if (st === 'domain') permBody.domain = identifier; else permBody.emailAddress = identifier;
    if (r.expiration_time) {
      try { validateExpirationTime(r.expiration_time as string); permBody.expirationTime = r.expiration_time as string; }
      catch (e) { results.push(`  - ${identifier}: Failed - ${(e as Error).message}`); failureCount++; continue; }
    }

    const cp: drive_v3.Params$Resource$Permissions$Create = {
      fileId: id, requestBody: permBody, supportsAllDrives: true, fields: 'id, type, role, emailAddress, domain, expirationTime',
    };
    if (st === 'user' || st === 'group') { cp.sendNotificationEmail = sendNotification; if (emailMessage) cp.emailMessage = emailMessage; }

    try {
      const res = await drive.permissions.create(cp);
      results.push(`  - ${formatPermissionInfo(res.data)}`);
      successCount++;
    } catch (e) {
      results.push(`  - ${identifier}: Failed - ${(e as Error).message}`);
      failureCount++;
    }
  }

  return [
    `Batch share results for '${metadata.name ?? 'Unknown'}'`,
    '',
    `Summary: ${successCount} succeeded, ${failureCount} failed`,
    '',
    'Results:',
    ...results,
    '',
    `View link: ${metadata.webViewLink ?? 'N/A'}`,
  ].join('\n');
}

async function updateDrivePermission(drive: drive_v3.Drive, args: Args): Promise<string> {
  const fileId = args.file_id as string;
  const permissionId = args.permission_id as string;
  let role = args.role as string | undefined;
  const expirationTime = args.expiration_time as string | undefined;

  if (!role && !expirationTime) throw new Error('Must provide at least one of: role, expiration_time');
  if (role) validateShareRole(role);
  if (expirationTime) validateExpirationTime(expirationTime);

  const { id, metadata } = await resolveDriveItem(drive, fileId, 'name');

  if (!role) {
    const cur = await drive.permissions.get({ fileId: id, permissionId, supportsAllDrives: true, fields: 'role' });
    role = cur.data.role || 'reader';
  }

  const body: drive_v3.Schema$Permission = { role };
  if (expirationTime) body.expirationTime = expirationTime;

  const res = await drive.permissions.update({
    fileId: id, permissionId, requestBody: body, supportsAllDrives: true,
    fields: 'id, type, role, emailAddress, domain, expirationTime',
  });

  return [
    `Successfully updated permission on '${metadata.name ?? 'Unknown'}'`,
    '',
    'Updated permission:',
    `  - ${formatPermissionInfo(res.data)}`,
  ].join('\n');
}

async function removeDrivePermission(drive: drive_v3.Drive, args: Args): Promise<string> {
  const fileId = args.file_id as string;
  const permissionId = args.permission_id as string;

  const { id, metadata } = await resolveDriveItem(drive, fileId, 'name');
  await drive.permissions.delete({ fileId: id, permissionId, supportsAllDrives: true });

  return [
    `Successfully removed permission from '${metadata.name ?? 'Unknown'}'`,
    '',
    `Permission ID '${permissionId}' has been revoked.`,
  ].join('\n');
}

async function transferDriveOwnership(drive: drive_v3.Drive, args: Args): Promise<string> {
  const fileId = args.file_id as string;
  const newOwnerEmail = args.new_owner_email as string;
  const moveToRoot = (args.move_to_new_owners_root as boolean) ?? false;

  const { id, metadata } = await resolveDriveItem(drive, fileId, 'name, owners');
  const currentOwners = (metadata.owners || []) as Array<{ emailAddress?: string }>;
  const ownerEmails = currentOwners.map(o => o.emailAddress || 'unknown');

  await drive.permissions.create({
    fileId: id,
    requestBody: { type: 'user', role: 'owner', emailAddress: newOwnerEmail },
    transferOwnership: true,
    moveToNewOwnersRoot: moveToRoot,
    supportsAllDrives: true,
    fields: 'id, type, role, emailAddress',
  });

  const out = [
    `Successfully transferred ownership of '${metadata.name ?? 'Unknown'}'`,
    '',
    `New owner: ${newOwnerEmail}`,
    `Previous owner(s): ${ownerEmails.join(', ')}`,
  ];
  if (moveToRoot) out.push(`File moved to ${newOwnerEmail}'s My Drive root.`);
  out.push('', 'Note: Previous owner now has editor access.');
  return out.join('\n');
}

async function setDriveFilePermissions(drive: drive_v3.Drive, args: Args): Promise<string> {
  const fileId = args.file_id as string;
  const linkSharing = args.link_sharing as string | undefined;
  const writersCanShare = args.writers_can_share as boolean | undefined;
  const copyRestrict = args.copy_requires_writer_permission as boolean | undefined;

  if (linkSharing === undefined && writersCanShare === undefined && copyRestrict === undefined) {
    throw new Error('Must provide at least one of: link_sharing, writers_can_share, copy_requires_writer_permission');
  }
  const validLink = new Set(['off', 'reader', 'commenter', 'writer']);
  if (linkSharing !== undefined && !validLink.has(linkSharing)) {
    throw new Error(`Invalid link_sharing '${linkSharing}'. Must be one of: ${[...validLink].sort().join(', ')}`);
  }

  const { id, metadata } = await resolveDriveItem(drive, fileId, 'name, webViewLink');
  const fileName = metadata.name ?? 'Unknown';
  const changes: string[] = [];

  // File-level settings
  const fileBody: Record<string, unknown> = {};
  if (writersCanShare !== undefined) fileBody.writersCanShare = writersCanShare;
  if (copyRestrict !== undefined) fileBody.copyRequiresWriterPermission = copyRestrict;

  if (Object.keys(fileBody).length) {
    await drive.files.update({ fileId: id, requestBody: fileBody, supportsAllDrives: true, fields: 'id' });
    if (writersCanShare !== undefined) changes.push(`  - Editors sharing: ${writersCanShare ? 'allowed' : 'restricted to owner'}`);
    if (copyRestrict !== undefined) changes.push(`  - Viewers copy/print/download: ${copyRestrict ? 'restricted' : 'allowed'}`);
  }

  // Link sharing
  if (linkSharing !== undefined) {
    const permRes = await drive.permissions.list({ fileId: id, supportsAllDrives: true, fields: 'permissions(id, type, role)' });
    const anyonePerms = (permRes.data.permissions || []).filter(p => p.type === 'anyone');

    if (linkSharing === 'off') {
      if (anyonePerms.length) {
        for (const p of anyonePerms) await drive.permissions.delete({ fileId: id, permissionId: p.id!, supportsAllDrives: true });
        changes.push('  - Link sharing: disabled (restricted to specific people)');
      } else {
        changes.push('  - Link sharing: already off (no change)');
      }
    } else {
      if (anyonePerms.length) {
        await drive.permissions.update({
          fileId: id, permissionId: anyonePerms[0].id!,
          requestBody: { role: linkSharing, allowFileDiscovery: false },
          supportsAllDrives: true, fields: 'id, type, role',
        });
        changes.push(`  - Link sharing: updated to '${linkSharing}'`);
      } else {
        await drive.permissions.create({
          fileId: id,
          requestBody: { type: 'anyone', role: linkSharing, allowFileDiscovery: false },
          supportsAllDrives: true, fields: 'id, type, role',
        });
        changes.push(`  - Link sharing: enabled as '${linkSharing}'`);
      }
    }
  }

  return [
    `Permission settings updated for '${fileName}'`,
    '',
    'Changes:',
    ...(changes.length ? changes : ['  - No changes (already configured)']),
    '',
    `View link: ${metadata.webViewLink ?? 'N/A'}`,
  ].join('\n');
}

// ============================================================
// Router
// ============================================================

const HANDLER_MAP: Record<string, (drive: drive_v3.Drive, args: Args) => Promise<string>> = {
  search_drive_files: searchDriveFiles,
  get_drive_file_content: getDriveFileContent,
  get_drive_file_download_url: getDriveFileDownloadUrl,
  import_to_google_doc: importToGoogleDoc,
  list_drive_items: listDriveItems,
  create_drive_folder: createDriveFolder,
  create_drive_file: createDriveFile,
  update_drive_file: updateDriveFile,
  copy_drive_file: copyDriveFile,
  get_drive_file_permissions: getDriveFilePermissions,
  check_drive_file_public_access: checkDriveFilePublicAccess,
  get_drive_shareable_link: getDriveShareableLink,
  share_drive_file: shareDriveFile,
  batch_share_drive_file: batchShareDriveFile,
  update_drive_permission: updateDrivePermission,
  remove_drive_permission: removeDrivePermission,
  transfer_drive_ownership: transferDriveOwnership,
  set_drive_file_permissions: setDriveFilePermissions,
};

export async function handleDriveToolCall(
  name: string,
  args: Record<string, unknown>,
  drive: drive_v3.Drive,
): Promise<string> {
  const handler = HANDLER_MAP[name];
  if (!handler) throw new Error(`Unknown drive tool: ${name}`);
  return handler(drive, args);
}
