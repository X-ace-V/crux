// google-workspace/drive/helpers.ts
// Shared utilities for Google Drive operations including permission checking,
// shortcut resolution, and query detection.

import type { drive_v3 } from 'googleapis';

// ============================================================
// Constants
// ============================================================

export const VALID_SHARE_ROLES = new Set(['reader', 'commenter', 'writer']);
export const VALID_SHARE_TYPES = new Set(['user', 'group', 'domain', 'anyone']);
export const FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder';
export const SHORTCUT_MIME_TYPE = 'application/vnd.google-apps.shortcut';

const RFC3339_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/** Precompiled regex patterns for detecting structured Drive queries vs free text */
const DRIVE_QUERY_PATTERNS = [
  /\b\w+\s*(=|!=|>|<)\s*['"].*?['"]/i,       // field = 'value'
  /\b\w+\s*(=|!=|>|<)\s*\d+/i,                // field = number
  /\bcontains\b/i,                              // contains operator
  /\bin\s+parents\b/i,                          // in parents
  /\btrashed\s*=\s*(true|false)\b/i,           // trashed=true/false
  /\bstarred\s*=\s*(true|false)\b/i,           // starred=true/false
  /['"][^'"]+['"]\s+in\s+parents/i,            // 'parentId' in parents
  /\bfullText\s+contains\b/i,                  // fullText contains
  /\bname\s*(=|contains)\b/i,                  // name = or name contains
  /\bmimeType\s*(=|!=)\b/i,                    // mimeType operators
];

// ============================================================
// Query Helpers
// ============================================================

/** Check if a query string looks like a structured Drive API query or free text */
export function isStructuredQuery(query: string): boolean {
  return DRIVE_QUERY_PATTERNS.some(p => p.test(query));
}

/** Build common list parameters for Drive API calls */
export function buildDriveListParams(opts: {
  query: string;
  pageSize: number;
  driveId?: string;
  includeItemsFromAllDrives?: boolean;
  corpora?: string;
}): drive_v3.Params$Resource$Files$List {
  const params: drive_v3.Params$Resource$Files$List = {
    q: opts.query,
    pageSize: opts.pageSize,
    fields: 'nextPageToken, files(id, name, mimeType, webViewLink, iconLink, modifiedTime, size)',
    supportsAllDrives: true,
    includeItemsFromAllDrives: opts.includeItemsFromAllDrives ?? true,
  };

  if (opts.driveId) {
    params.driveId = opts.driveId;
    params.corpora = opts.corpora || 'drive';
  } else if (opts.corpora) {
    params.corpora = opts.corpora;
  }

  return params;
}

// ============================================================
// Shortcut Resolution
// ============================================================

/**
 * Resolve a Drive shortcut so downstream callers operate on the real item.
 * Returns the resolved file ID and its metadata.
 */
export async function resolveDriveItem(
  drive: drive_v3.Drive,
  fileId: string,
  extraFields?: string,
  maxDepth = 5,
): Promise<{ id: string; metadata: drive_v3.Schema$File }> {
  let currentId = fileId;
  const baseFields = 'id, mimeType, parents, shortcutDetails(targetId, targetMimeType)';
  const fields = extraFields ? `${baseFields}, ${extraFields}` : baseFields;

  for (let depth = 0; ; depth++) {
    const res = await drive.files.get({
      fileId: currentId,
      fields,
      supportsAllDrives: true,
    });
    const metadata = res.data;

    if (metadata.mimeType !== SHORTCUT_MIME_TYPE) {
      return { id: currentId, metadata };
    }

    const targetId = metadata.shortcutDetails?.targetId;
    if (!targetId) throw new Error(`Shortcut "${currentId}" is missing target details.`);

    if (depth >= maxDepth) {
      throw new Error(`Shortcut resolution exceeded ${maxDepth} hops starting from "${fileId}".`);
    }
    currentId = targetId;
  }
}

/**
 * Resolve a folder ID that might be a shortcut, ensuring the final target is a folder.
 */
export async function resolveFolderId(
  drive: drive_v3.Drive,
  folderId: string,
): Promise<string> {
  const { id, metadata } = await resolveDriveItem(drive, folderId);
  if (metadata.mimeType !== FOLDER_MIME_TYPE) {
    throw new Error(`Resolved ID "${id}" (from "${folderId}") is not a folder; mimeType=${metadata.mimeType}.`);
  }
  return id;
}

// ============================================================
// Permission Helpers
// ============================================================

/** Check if file has 'anyone with the link' permission */
export function checkPublicLinkPermission(permissions: drive_v3.Schema$Permission[]): boolean {
  return permissions.some(
    p => p.type === 'anyone' && ['reader', 'writer', 'commenter'].includes(p.role || ''),
  );
}

/** Format a permission object for human-readable display */
export function formatPermissionInfo(perm: drive_v3.Schema$Permission): string {
  const permType = perm.type || 'unknown';
  const role = perm.role || 'unknown';
  const permId = perm.id || '';

  let base: string;
  switch (permType) {
    case 'anyone':
      base = `Anyone with the link (${role}) [id: ${permId}]`;
      break;
    case 'user':
      base = `User: ${perm.emailAddress || 'unknown'} (${role}) [id: ${permId}]`;
      break;
    case 'group':
      base = `Group: ${perm.emailAddress || 'unknown'} (${role}) [id: ${permId}]`;
      break;
    case 'domain':
      base = `Domain: ${perm.domain || 'unknown'} (${role}) [id: ${permId}]`;
      break;
    default:
      base = `${permType} (${role}) [id: ${permId}]`;
  }

  const extras: string[] = [];
  if (perm.expirationTime) extras.push(`expires: ${perm.expirationTime}`);

  return extras.length ? `${base} | ${extras.join(', ')}` : base;
}

/** Get the Drive image URL for publicly shared images */
export function getDriveImageUrl(fileId: string): string {
  return `https://drive.google.com/uc?export=view&id=${fileId}`;
}

// ============================================================
// Validation Helpers
// ============================================================

export function validateShareRole(role: string): void {
  if (!VALID_SHARE_ROLES.has(role)) {
    throw new Error(`Invalid role "${role}". Must be one of: ${[...VALID_SHARE_ROLES].sort().join(', ')}`);
  }
}

export function validateShareType(shareType: string): void {
  if (!VALID_SHARE_TYPES.has(shareType)) {
    throw new Error(`Invalid share_type "${shareType}". Must be one of: ${[...VALID_SHARE_TYPES].sort().join(', ')}`);
  }
}

export function validateExpirationTime(expirationTime: string): void {
  if (!RFC3339_PATTERN.test(expirationTime)) {
    throw new Error(
      `Invalid expiration_time "${expirationTime}". Must be RFC 3339 format (e.g., "2025-01-15T00:00:00Z").`,
    );
  }
}
