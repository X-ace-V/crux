// services/cloud/remoteQueryRelay.ts
// Generic desktop → cloud request/response relay over the channels bridge
// (hosted half: routes/cloud/relay.ts). Same transport as remoteChatRelay,
// but bidirectionally correlated: the desktop registers a pending promise
// keyed by requestId, hosted pushes 'remote_query' to the cloud device, the
// cloud answers via POST /api/cloud/relay/query-reply, hosted pushes
// 'remote_query_reply' back, and the bridge consumer settles the promise.
//
// Every helper resolves to null (never throws) on offline / timeout /
// cloud-side error — callers treat null as "cloud unavailable" and fall back
// to local data.
//
// Query kinds served by the cloud device:
//   sessions_list  — paginated session summaries (sidebar merge)
//   session_detail — one session incl. full message history
//   session_delete — stop + remove a session (sidebar delete button)
//   file_list      — Computer panel: list a cloud session's project files
//   file_content   — Computer panel: read one file (text or base64 binary)
//   image_content  — serve a generated/uploaded image's bytes by id

import fs from 'fs';
import path from 'path';
import { getBootstrapToken } from '../../auth/localTokenValidator.js';
import { HOSTED_URL } from '../../config/hostedUrl.js';
import {
  runWithPinnedUserDb,
  getSessionsPaginated,
  getSession,
  deleteSession,
} from '../storage/database.js';
import { getSession as smGetSession, stopSession as smStopSession } from '../session/sessionManager.js';
import { sanitizeSession } from '../../utils/sanitizeResponse.js';
import { listSessionFileEntries, readSessionFileContent, writeSessionFileContent, readSessionFileRaw, zipSessionFiles, createSessionFile, createSessionFolder, renameSessionEntry, deleteSessionEntry, PREVIEW_MAX_CLOUD, DOWNLOAD_MAX_CLOUD } from '../../routes/files.js';
import { getImageAsBase64 } from '../../routes/upload.js';
import { getUserPaths } from '../../config.js';
import { createLogger, errMsg } from '../../utils/logger.js';

const log = createLogger('REMOTE-QUERY');

const hostedUrl = (p: string): string => `${HOSTED_URL.replace(/\/$/, '')}${p}`;

type QueryKind =
  | 'sessions_list'
  | 'session_detail'
  | 'session_delete'
  | 'file_list'
  | 'file_content'
  | 'file_write'
  | 'file_download'
  | 'files_zip'
  | 'fs_create'
  | 'fs_rename'
  | 'fs_delete'
  | 'image_content';

// ── Desktop side ───────────────────────────────────────────────────────────

interface PendingQuery {
  resolve: (value: unknown) => void;
  timer: NodeJS.Timeout;
}
const pendingQueries = new Map<string, PendingQuery>();
let querySeq = 0;

const settleQuery = (requestId: string, value: unknown): void => {
  const pending = pendingQueries.get(requestId);
  if (!pending) return;
  pendingQueries.delete(requestId);
  clearTimeout(pending.timer);
  pending.resolve(value);
};

/** Bridge consumer (desktop): a query reply arrived — settle the pending promise. */
export const handleRemoteQueryReplyOnDesktop = (data: {
  requestId: string;
  ok: boolean;
  result?: unknown;
}): void => {
  settleQuery(data.requestId, data.ok ? (data.result ?? null) : null);
};

const queryCloud = async (kind: QueryKind, params: unknown, timeoutMs: number): Promise<unknown> => {
  const token = getBootstrapToken();
  if (!token) return null;
  const requestId = `rq-${Date.now()}-${++querySeq}`;

  const promise = new Promise<unknown>((resolve) => {
    const timer = setTimeout(() => settleQuery(requestId, null), timeoutMs);
    timer.unref?.();
    pendingQueries.set(requestId, { resolve, timer });
  });

  try {
    const res = await fetch(hostedUrl('/api/cloud/relay/query'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ requestId, kind, params }),
      signal: AbortSignal.timeout(Math.min(timeoutMs, 5_000)),
    });
    const body = res.ok ? await res.json() as { delivered?: boolean } : { delivered: false };
    // Cloud offline / not delivered — don't sit on the timeout, fail fast.
    if (!body.delivered) settleQuery(requestId, null);
  } catch (err) {
    log.warn(`relay query ${kind} failed: ${errMsg(err)}`);
    settleQuery(requestId, null);
  }
  return promise;
};

export interface CloudSessionSummary {
  id: string;
  title: string | null;
  mode: string;
  folderPath: string | null;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  firstMessage: string | null;
  originChannel: string | null;
}

/** Desktop: list sessions stored on the paired cloud device. */
export const queryCloudSessions = (
  params: { limit: number; cursor?: string; search?: string },
): Promise<CloudSessionSummary[] | null> =>
  queryCloud('sessions_list', params, 6_000) as Promise<CloudSessionSummary[] | null>;

/** Desktop: fetch one cloud session with its full message history. */
export const queryCloudSessionDetail = (sessionId: string): Promise<Record<string, unknown> | null> =>
  queryCloud('session_detail', { sessionId }, 10_000) as Promise<Record<string, unknown> | null>;

/** Desktop: delete a session on the cloud device. Resolves false when unreachable. */
export const queryCloudSessionDelete = async (sessionId: string): Promise<boolean> => {
  const result = await queryCloud('session_delete', { sessionId }, 10_000) as { success?: boolean } | null;
  return !!result?.success;
};

export interface CloudFileEntry { path: string; size: number; isDirectory: boolean; }

/** Desktop: list a cloud session's project files (Computer panel). */
export const queryCloudFileList = (
  sessionId: string,
): Promise<{ files: CloudFileEntry[]; truncated: boolean } | null> =>
  queryCloud('file_list', { sessionId }, 8_000) as Promise<{ files: CloudFileEntry[]; truncated: boolean } | null>;

/** Desktop: read one file from a cloud session (text or base64 binary). */
export const queryCloudFileContent = (
  sessionId: string,
  filePath: string,
): Promise<{ content: string; encoding: string; mimeType: string } | null> =>
  queryCloud('file_content', { sessionId, path: filePath }, 10_000) as Promise<{ content: string; encoding: string; mimeType: string } | null>;

/** Desktop: overwrite a file on a cloud session. null = cloud unreachable. */
export const queryCloudFileWrite = (
  sessionId: string,
  filePath: string,
  content: string,
): Promise<{ ok: boolean; status: number; error: string } | null> =>
  queryCloud('file_write', { sessionId, path: filePath, content }, 10_000) as Promise<{ ok: boolean; status: number; error: string } | null>;

/** Desktop: fetch a generated/uploaded image's bytes from the cloud device. */
export const queryCloudImage = (
  imageId: string,
): Promise<{ data: string; mimeType: string } | null> =>
  queryCloud('image_content', { imageId }, 10_000) as Promise<{ data: string; mimeType: string } | null>;

type DownloadResult =
  | { ok: true; base64: string; mimeType: string; filename: string }
  | { ok: false; status: number; error: string };
type ZipResult =
  | { ok: true; base64: string; filename: string }
  | { ok: false; status: number; error: string };

/** Desktop: download one file's raw bytes from a cloud session. */
export const queryCloudFileDownload = (
  sessionId: string,
  filePath: string,
): Promise<DownloadResult | null> =>
  queryCloud('file_download', { sessionId, path: filePath }, 20_000) as Promise<DownloadResult | null>;

/** Desktop: zip a cloud session's whole workspace and pull it back. */
export const queryCloudFilesZip = (
  sessionId: string,
): Promise<ZipResult | null> =>
  queryCloud('files_zip', { sessionId }, 25_000) as Promise<ZipResult | null>;

/** Desktop: create a file/folder on a cloud session. null = cloud unreachable. */
export const queryCloudCreate = (
  sessionId: string,
  filePath: string,
  kind: 'file' | 'folder',
): Promise<{ ok: boolean; status: number; error: string } | null> =>
  queryCloud('fs_create', { sessionId, path: filePath, kind }, 10_000) as Promise<{ ok: boolean; status: number; error: string } | null>;

/** Desktop: rename a file/folder on a cloud session. null = cloud unreachable. */
export const queryCloudRename = (
  sessionId: string,
  from: string,
  to: string,
): Promise<{ ok: boolean; status: number; error: string } | null> =>
  queryCloud('fs_rename', { sessionId, from, to }, 10_000) as Promise<{ ok: boolean; status: number; error: string } | null>;

/** Desktop: delete a file/folder on a cloud session. null = cloud unreachable. */
export const queryCloudDelete = (
  sessionId: string,
  filePath: string,
): Promise<{ ok: boolean; status: number; error: string } | null> =>
  queryCloud('fs_delete', { sessionId, path: filePath }, 10_000) as Promise<{ ok: boolean; status: number; error: string } | null>;

// ── Cloud side ─────────────────────────────────────────────────────────────

const SESSIONS_LIST_MAX = 100;

const runSessionsList = async (
  username: string,
  params: { limit?: number; cursor?: string; search?: string },
): Promise<CloudSessionSummary[]> => {
  const limit = Math.min(Math.max(Number(params?.limit) || 20, 1), SESSIONS_LIST_MAX);
  const { sessions } = await getSessionsPaginated(
    limit,
    username,
    typeof params?.cursor === 'string' ? params.cursor : undefined,
    typeof params?.search === 'string' ? params.search : undefined,
  );
  return sessions.map((s) => ({
    id: s.id,
    title: s.title,
    mode: s.mode,
    folderPath: s.folderPath,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    messageCount: s.messageCount ?? 0,
    firstMessage: s.firstMessage ?? null,
    originChannel: s.originChannel ?? null,
  }));
};

const runSessionDetail = async (username: string, params: { sessionId?: string }): Promise<unknown> => {
  const sessionId = params?.sessionId;
  if (!sessionId || typeof sessionId !== 'string') return null;
  const session = await getSession(sessionId);
  if (!session || session.userId !== username) return null;
  return sanitizeSession(session);
};

const runSessionDelete = async (username: string, params: { sessionId?: string }): Promise<{ success: boolean }> => {
  const sessionId = params?.sessionId;
  if (!sessionId || typeof sessionId !== 'string') return { success: false };
  const session = await getSession(sessionId);
  if (!session || session.userId !== username) return { success: false };

  const sandboxPath = smGetSession(sessionId)?.sandboxPath ?? session.sandboxPath ?? null;
  if (smGetSession(sessionId)) {
    await smStopSession(sessionId).catch((err) => log.warn(`stop before delete failed: ${errMsg(err)}`));
  }
  const resolvedSandbox = sandboxPath ?? path.join(getUserPaths(username).sandboxesDir, sessionId);
  if (resolvedSandbox && fs.existsSync(resolvedSandbox)) {
    try { fs.rmSync(resolvedSandbox, { recursive: true, force: true }); } catch { /* best-effort */ }
  }
  const deleted = await deleteSession(sessionId);
  return { success: deleted };
};

const runFileList = async (username: string, params: { sessionId?: string }): Promise<unknown> => {
  const sessionId = params?.sessionId;
  if (!sessionId || typeof sessionId !== 'string') return null;
  // Ownership: only serve files for a session this user actually owns.
  const session = await getSession(sessionId);
  if (!session || session.userId !== username) {
    log.warn(`file_list: session ${sessionId} not owned by ${username} (found=${!!session}, owner=${session?.userId ?? 'none'})`);
    return null;
  }
  const result = await listSessionFileEntries(sessionId);
  log.info(`file_list ${sessionId}: ${result ? `${result.files.length} files` : 'no roots/dir'}`);
  return result;
};

const runFileContent = async (
  username: string,
  params: { sessionId?: string; path?: string },
): Promise<unknown> => {
  const sessionId = params?.sessionId;
  const filePath = params?.path;
  if (!sessionId || typeof sessionId !== 'string' || !filePath || typeof filePath !== 'string') return null;
  const session = await getSession(sessionId);
  if (!session || session.userId !== username) return null;
  // Cloud read crosses the relay — keep the payload bounded.
  const result = await readSessionFileContent(sessionId, filePath, PREVIEW_MAX_CLOUD);
  if (!result.ok) return null;
  return { content: result.content, encoding: result.encoding, mimeType: result.mimeType };
};

const runFileWrite = async (
  username: string,
  params: { sessionId?: string; path?: string; content?: string },
): Promise<unknown> => {
  const sessionId = params?.sessionId;
  const filePath = params?.path;
  const content = params?.content;
  if (
    !sessionId || typeof sessionId !== 'string' ||
    !filePath || typeof filePath !== 'string' ||
    typeof content !== 'string'
  ) {
    return { ok: false, status: 400, error: 'Missing path or content' };
  }
  const session = await getSession(sessionId);
  if (!session || session.userId !== username) {
    return { ok: false, status: 403, error: 'Access denied' };
  }
  const result = await writeSessionFileContent(sessionId, filePath, content);
  if (result.ok) {
    log.info(`file_write ${sessionId}: ${filePath} (${Buffer.byteLength(content, 'utf-8')} bytes)`);
    return { ok: true, status: 200, error: '' };
  }
  return { ok: false, status: result.status, error: result.error };
};

const runFileDownload = async (
  username: string,
  params: { sessionId?: string; path?: string },
): Promise<unknown> => {
  const sessionId = params?.sessionId;
  const filePath = params?.path;
  if (!sessionId || typeof sessionId !== 'string' || !filePath || typeof filePath !== 'string') {
    return { ok: false, status: 400, error: 'Missing path' };
  }
  const session = await getSession(sessionId);
  if (!session || session.userId !== username) return { ok: false, status: 403, error: 'Access denied' };
  return readSessionFileRaw(sessionId, filePath, DOWNLOAD_MAX_CLOUD);
};

const runFilesZip = async (username: string, params: { sessionId?: string }): Promise<unknown> => {
  const sessionId = params?.sessionId;
  if (!sessionId || typeof sessionId !== 'string') return { ok: false, status: 400, error: 'Missing sessionId' };
  const session = await getSession(sessionId);
  if (!session || session.userId !== username) return { ok: false, status: 403, error: 'Access denied' };
  const result = await zipSessionFiles(sessionId, DOWNLOAD_MAX_CLOUD);
  if (result.ok) log.info(`files_zip ${sessionId}: ${Math.round(result.base64.length / 1366)}KB`);
  return result;
};

const runFsCreate = async (
  username: string,
  params: { sessionId?: string; path?: string; kind?: 'file' | 'folder' },
): Promise<unknown> => {
  const sessionId = params?.sessionId;
  const filePath = params?.path;
  if (!sessionId || typeof sessionId !== 'string' || !filePath || typeof filePath !== 'string') {
    return { ok: false, status: 400, error: 'Missing path' };
  }
  const session = await getSession(sessionId);
  if (!session || session.userId !== username) return { ok: false, status: 403, error: 'Access denied' };
  const result = params?.kind === 'folder'
    ? await createSessionFolder(sessionId, filePath)
    : await createSessionFile(sessionId, filePath);
  if (result.ok) log.info(`fs_create ${sessionId}: ${params?.kind ?? 'file'} ${filePath}`);
  return result;
};

const runFsRename = async (
  username: string,
  params: { sessionId?: string; from?: string; to?: string },
): Promise<unknown> => {
  const sessionId = params?.sessionId;
  const from = params?.from;
  const to = params?.to;
  if (
    !sessionId || typeof sessionId !== 'string' ||
    !from || typeof from !== 'string' || !to || typeof to !== 'string'
  ) {
    return { ok: false, status: 400, error: 'Missing from/to' };
  }
  const session = await getSession(sessionId);
  if (!session || session.userId !== username) return { ok: false, status: 403, error: 'Access denied' };
  const result = await renameSessionEntry(sessionId, from, to);
  if (result.ok) log.info(`fs_rename ${sessionId}: ${from} -> ${to}`);
  return result;
};

const runFsDelete = async (username: string, params: { sessionId?: string; path?: string }): Promise<unknown> => {
  const sessionId = params?.sessionId;
  const filePath = params?.path;
  if (!sessionId || typeof sessionId !== 'string' || !filePath || typeof filePath !== 'string') {
    return { ok: false, status: 400, error: 'Missing path' };
  }
  const session = await getSession(sessionId);
  if (!session || session.userId !== username) return { ok: false, status: 403, error: 'Access denied' };
  const result = await deleteSessionEntry(sessionId, filePath);
  if (result.ok) log.info(`fs_delete ${sessionId}: ${filePath}`);
  return result;
};

const runImageContent = async (username: string, params: { imageId?: string }): Promise<unknown> => {
  const imageId = params?.imageId;
  if (!imageId || typeof imageId !== 'string') return null;
  return getImageAsBase64(imageId, username);
};

/** Bridge consumer (cloud): run a relayed query and POST the reply back. */
export const handleRemoteQueryOnCloud = async (data: {
  requestId: string;
  username: string;
  kind: QueryKind;
  params?: unknown;
}): Promise<void> => {
  const token = getBootstrapToken();
  if (!token || !data?.requestId || !data?.username) return;

  let ok = false;
  let result: unknown = null;
  try {
    result = await runWithPinnedUserDb(data.username, async () => {
      const params = (data.params ?? {}) as any;
      switch (data.kind) {
        case 'sessions_list': return runSessionsList(data.username, params);
        case 'session_detail': return runSessionDetail(data.username, params);
        case 'session_delete': return runSessionDelete(data.username, params);
        case 'file_list': return runFileList(data.username, params);
        case 'file_content': return runFileContent(data.username, params);
        case 'file_write': return runFileWrite(data.username, params);
        case 'file_download': return runFileDownload(data.username, params);
        case 'files_zip': return runFilesZip(data.username, params);
        case 'fs_create': return runFsCreate(data.username, params);
        case 'fs_rename': return runFsRename(data.username, params);
        case 'fs_delete': return runFsDelete(data.username, params);
        case 'image_content': return runImageContent(data.username, params);
        default: throw new Error(`unknown query kind: ${data.kind}`);
      }
    });
    ok = true;
  } catch (err) {
    log.error(`remote query ${data.kind} failed for ${data.username}: ${errMsg(err)}`);
  }

  try {
    await fetch(hostedUrl('/api/cloud/relay/query-reply'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ requestId: data.requestId, ok, result }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    log.warn(`relay query-reply failed: ${errMsg(err)}`);
  }
};
