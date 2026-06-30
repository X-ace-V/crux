// routes/files.ts — Project file listing and reading API
import type { FastifyRequest, FastifyReply } from 'fastify';
import fs from 'fs';
import path from 'path';
import ignore from 'ignore';
import { getSession } from '../services/session/sessionManager.js';
import { getSession as getDbSession } from '../services/storage/database.js';
import AdmZip from 'adm-zip';
import { isCloudDevice } from '../config/deviceKind.js';
import { hasActiveCloudPairing } from '../services/cloud/deviceSync.js';
import {
  queryCloudFileList,
  queryCloudFileContent,
  queryCloudFileWrite,
  queryCloudFilesZip,
  queryCloudFileDownload,
  queryCloudCreate,
  queryCloudRename,
  queryCloudDelete,
} from '../services/cloud/remoteQueryRelay.js';

// Desktop only: should this read also consult the paired cloud device? Cloud /
// channel-started sessions hold their files on the cloud device, not here.
const cloudConsult = (username: string | undefined): username is string =>
  !!username && !isCloudDevice() && hasActiveCloudPairing(username);

// Directories always excluded from listing — harness-owned dirs (.crux-*) are
// kept here as a belt-and-braces guard in case legacy copies still exist in a
// user's project from before skills moved to the bundled path.
const ALWAYS_EXCLUDE = new Set([
  '.git', 'node_modules', '__pycache__', '.DS_Store',
  '.next', 'dist', 'build', '.venv', 'venv', '.env',
  '.turbo', '.cache', '.parcel-cache',
  '.crux-skills',
]);

const MAX_DEPTH = 15;
const MAX_ENTRIES = 5000;

interface FileEntry {
  path: string;
  size: number;
  isDirectory: boolean;
}

// Recursively list files, respecting .gitignore and hard-coded exclusions
function listFilesRecursive(
  rootDir: string,
  ig: ReturnType<typeof ignore>,
  currentDir: string,
  depth: number,
  results: FileEntry[],
): boolean {
  if (depth > MAX_DEPTH || results.length >= MAX_ENTRIES) return results.length >= MAX_ENTRIES;

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(currentDir, { withFileTypes: true });
  } catch {
    return false;
  }

  for (const entry of entries) {
    if (results.length >= MAX_ENTRIES) return true;
    if (ALWAYS_EXCLUDE.has(entry.name)) continue;

    const fullPath = path.join(currentDir, entry.name);
    const relativePath = path.relative(rootDir, fullPath).replace(/\\/g, '/');

    const testPath = entry.isDirectory() ? relativePath + '/' : relativePath;
    if (ig.ignores(testPath)) continue;

    const isDir = entry.isDirectory();
    let size = 0;
    if (!isDir) {
      try {
        size = fs.statSync(fullPath).size;
      } catch {
        // skip unreadable files
      }
    }

    results.push({ path: relativePath, size, isDirectory: isDir });

    if (isDir) {
      const truncated = listFilesRecursive(rootDir, ig, fullPath, depth + 1, results);
      if (truncated) return true;
    }
  }

  return false;
}

// Folder-connect sessions have BOTH a folderPath (the user's project) and a
// sandboxPath (where skill-generated assets land — xlsx_builder, pptx_builder,
// generate_image). Returning only folderPath made every generated office file
// invisible to /files (sidebar) and unresolvable via /file/native-path (chat
// pill). Return both, folder first — callers iterate and folder wins on
// collision so a file present in both still resolves to the user-owned copy.
async function resolveSessionRoots(sessionId: string): Promise<string[]> {
  const collect = (folder: string | null | undefined, sandbox: string | null | undefined): string[] =>
    [folder, sandbox].filter((p): p is string => typeof p === 'string' && p.length > 0);

  const memSession = getSession(sessionId);
  if (memSession) return collect(memSession.folderPath, memSession.sandboxPath);

  const dbSession = await getDbSession(sessionId);
  if (dbSession) return collect(dbSession.folderPath, dbSession.sandboxPath);

  return [];
}

// ── Reusable cores (shared by the HTTP routes and the cloud query relay) ──

// Walk a session's roots and return the deduped file list. Returns null when the
// session has no resolvable / existing directory. No ownership/HTTP concerns —
// callers handle those.
export async function listSessionFileEntries(
  sessionId: string,
): Promise<{ files: FileEntry[]; truncated: boolean } | null> {
  const roots = await resolveSessionRoots(sessionId);
  if (roots.length === 0) return null;

  const existingRoots = roots.filter((root) => fs.existsSync(root));
  if (existingRoots.length === 0) return null;

  // Walk each root, dedup by relativePath so a file present in both folder
  // and sandbox shows up once (folder wins — first in `existingRoots`).
  const files: FileEntry[] = [];
  const seenPaths = new Set<string>();
  let truncated = false;

  for (const root of existingRoots) {
    if (files.length >= MAX_ENTRIES) {
      truncated = true;
      break;
    }

    const ig = ignore();
    const gitignorePath = path.join(root, '.gitignore');
    try {
      if (fs.existsSync(gitignorePath)) {
        ig.add(fs.readFileSync(gitignorePath, 'utf-8'));
      }
    } catch {
      // ignore read errors
    }

    const rootEntries: FileEntry[] = [];
    const rootTruncated = listFilesRecursive(root, ig, root, 0, rootEntries);
    truncated = truncated || rootTruncated;

    for (const entry of rootEntries) {
      if (files.length >= MAX_ENTRIES) {
        truncated = true;
        break;
      }
      if (seenPaths.has(entry.path)) continue;
      seenPaths.add(entry.path);
      files.push(entry);
    }
  }

  return { files, truncated };
}

// ── GET /api/sessions/:sessionId/files ──

export const listFilesRoute = async (
  request: FastifyRequest<{ Params: { sessionId: string } }>,
  reply: FastifyReply,
) => {
  const { sessionId } = request.params;
  const userSlug = (request as any).authUser?.slug;
  const dbSession = await getDbSession(sessionId);

  // Cloud-runtime / cloud-only sessions: files live on the paired cloud device.
  // Proxy the listing there. Fall through to local handling only if the cloud
  // is unreachable AND a local copy exists.
  if ((!dbSession || dbSession.runtime === 'cloud') && cloudConsult(userSlug)) {
    const remote = await queryCloudFileList(sessionId);
    if (remote) return reply.send(remote);
  }

  // Ownership check (sessions store slug as userId).
  const userCuid = (request as any).authUser?.id;
  const ownsSession = (ownerId: string | null | undefined): boolean =>
    !!ownerId && (!userSlug || ownerId === userSlug || ownerId === userCuid);

  if (dbSession?.userId) {
    if (!ownsSession(dbSession.userId)) {
      return reply.status(403).send({ error: 'Access denied' });
    }
  } else {
    // No DB row yet. A brand-new session writes its row only AFTER the opencode
    // spawn+handshake (sessionManager registers the in-memory session at the very
    // end too), so the Explorer's first /files fetch races both stores. Treat an
    // unregistered session as "no files yet" rather than erroring: 403 logged a
    // spurious access error every new chat, and 404 makes the frontend latch
    // sessionGone and stop polling. The real listing arrives on the next fetch
    // (agent-done refresh) plus live file_change SSE diffs. If the in-memory
    // session IS registered but owned by someone else, that's a genuine 403.
    const memSession = getSession(sessionId);
    if (memSession && !ownsSession(memSession.userId) && !(userSlug && memSession.username === userSlug)) {
      return reply.status(403).send({ error: 'Access denied' });
    }
    if (!memSession) {
      return reply.send({ files: [], truncated: false });
    }
  }

  const result = await listSessionFileEntries(sessionId);
  if (!result) {
    return reply.status(404).send({ error: 'Session not found or no directory set' });
  }

  return reply.send(result);
};

// ── GET /api/sessions/:sessionId/file ──

const BINARY_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'svg',
  'pdf',
  'woff', 'woff2', 'ttf', 'eot', 'otf',
  'zip', 'tar', 'gz', 'rar',
  'mp3', 'wav', 'ogg', 'mp4', 'webm',
]);

const MIME_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  webm: 'video/webm',
};

// Preview read caps. A local session is just a localhost disk read, so it can
// be generous; a cloud session streams the file over the device relay, so keep
// that bounded. The route uses the local cap; the cloud relay responder
// (remoteQueryRelay) passes PREVIEW_MAX_CLOUD.
export const PREVIEW_MAX_LOCAL = 25 * 1024 * 1024;
export const PREVIEW_MAX_CLOUD = 12 * 1024 * 1024;

const mb = (bytes: number) => `${Math.round(bytes / (1024 * 1024))}MB`;

type ReadFileResult =
  | { ok: true; content: string; encoding: 'base64' | 'utf-8'; mimeType: string }
  | { ok: false; status: number; error: string };

// Resolve + read one file within a session's roots. Shared by the HTTP route and
// the cloud query relay. No ownership/HTTP concerns — callers handle those.
export async function readSessionFileContent(
  sessionId: string,
  filePath: string,
  maxSize: number = PREVIEW_MAX_LOCAL,
): Promise<ReadFileResult> {
  const roots = await resolveSessionRoots(sessionId);
  if (roots.length === 0) {
    return { ok: false, status: 404, error: 'Session not found or no directory set' };
  }

  // Try each root. Per-root traversal check; we only escalate to 403 when
  // EVERY root rejected the path as escaping, so a valid relative file in
  // root B isn't blocked by being a traversal vs. root A.
  let resolved: string | null = null;
  let traversalRejected = 0;
  for (const root of roots) {
    const normalizedRoot = path.resolve(root);
    const candidate = path.resolve(root, filePath);
    const inside = candidate === normalizedRoot || candidate.startsWith(normalizedRoot + path.sep);
    if (!inside) {
      traversalRejected++;
      continue;
    }
    if (fs.existsSync(candidate)) {
      resolved = candidate;
      break;
    }
  }

  if (!resolved) {
    if (traversalRejected === roots.length) {
      return { ok: false, status: 403, error: 'Path traversal not allowed' };
    }
    return { ok: false, status: 404, error: 'File not found' };
  }

  const stats = fs.statSync(resolved);
  if (stats.isDirectory()) {
    return { ok: false, status: 400, error: 'Path is a directory' };
  }
  if (stats.size > maxSize) {
    return { ok: false, status: 413, error: `File too large (>${mb(maxSize)})` };
  }

  const ext = path.extname(resolved).slice(1).toLowerCase();
  if (BINARY_EXTENSIONS.has(ext)) {
    const buffer = fs.readFileSync(resolved);
    const mimeType = MIME_TYPES[ext] || 'application/octet-stream';
    return { ok: true, content: buffer.toString('base64'), encoding: 'base64', mimeType };
  }

  const content = fs.readFileSync(resolved, 'utf-8');
  return { ok: true, content, encoding: 'utf-8', mimeType: 'text/plain' };
}

export const readFileRoute = async (
  request: FastifyRequest<{ Params: { sessionId: string }; Querystring: { path?: string } }>,
  reply: FastifyReply,
) => {
  const { sessionId } = request.params;
  const filePath = (request.query as { path?: string }).path;

  if (!filePath) {
    return reply.status(400).send({ error: 'Missing "path" query parameter' });
  }

  const userSlug = (request as any).authUser?.slug;
  const dbSession = await getDbSession(sessionId);

  // Cloud-runtime / cloud-only sessions: read the file from the cloud device.
  if ((!dbSession || dbSession.runtime === 'cloud') && cloudConsult(userSlug)) {
    const remote = await queryCloudFileContent(sessionId, filePath);
    if (remote) return reply.send(remote);
  }

  // Ownership check — sessions store slug as userId
  const userCuid = (request as any).authUser?.id;
  const fileOwnerMissing = !dbSession?.userId;
  const fileUserMismatch = dbSession?.userId && userSlug && dbSession.userId !== userSlug && dbSession.userId !== userCuid;
  if (fileOwnerMissing || fileUserMismatch) {
    return reply.status(403).send({ error: 'Access denied' });
  }

  const result = await readSessionFileContent(sessionId, filePath);
  if (!result.ok) {
    return reply.status(result.status).send({ error: result.error });
  }
  return reply.send({
    content: result.content,
    encoding: result.encoding,
    mimeType: result.mimeType,
  });
};

// ── PUT /api/sessions/:sessionId/file ──
// Overwrites the text content of an existing file in the session root. Mirrors
// readFileRoute's ownership + path-traversal checks. Refuses binary types and
// non-existent paths — this edits files the user is already viewing, it does
// not create new ones.

// Overwrite an existing text file within a session's roots. Shared by the HTTP
// route and the cloud query relay. No ownership/HTTP concerns — callers handle
// those.
export async function writeSessionFileContent(
  sessionId: string,
  filePath: string,
  content: string,
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const roots = await resolveSessionRoots(sessionId);
  if (roots.length === 0) {
    return { ok: false, status: 404, error: 'Session not found or no directory set' };
  }

  let resolved: string | null = null;
  let traversalRejected = 0;
  for (const root of roots) {
    const normalizedRoot = path.resolve(root);
    const candidate = path.resolve(root, filePath);
    const inside = candidate === normalizedRoot || candidate.startsWith(normalizedRoot + path.sep);
    if (!inside) {
      traversalRejected++;
      continue;
    }
    if (fs.existsSync(candidate)) {
      resolved = candidate;
      break;
    }
  }

  if (!resolved) {
    if (traversalRejected === roots.length) {
      return { ok: false, status: 403, error: 'Path traversal not allowed' };
    }
    return { ok: false, status: 404, error: 'File not found' };
  }

  const stats = fs.statSync(resolved);
  if (stats.isDirectory()) {
    return { ok: false, status: 400, error: 'Path is a directory' };
  }

  const ext = path.extname(resolved).slice(1).toLowerCase();
  if (BINARY_EXTENSIONS.has(ext)) {
    return { ok: false, status: 415, error: 'Cannot edit binary files' };
  }

  if (Buffer.byteLength(content, 'utf-8') > PREVIEW_MAX_LOCAL) {
    return { ok: false, status: 413, error: `Content too large (>${mb(PREVIEW_MAX_LOCAL)})` };
  }

  try {
    fs.writeFileSync(resolved, content, 'utf-8');
  } catch {
    return { ok: false, status: 500, error: 'Failed to write file' };
  }

  return { ok: true };
}

export const writeFileRoute = async (
  request: FastifyRequest<{
    Params: { sessionId: string };
    Body: { path?: string; content?: string };
  }>,
  reply: FastifyReply,
) => {
  const { sessionId } = request.params;
  const { path: filePath, content } = request.body ?? {};

  if (!filePath) {
    return reply.status(400).send({ error: 'Missing "path" in body' });
  }
  if (typeof content !== 'string') {
    return reply.status(400).send({ error: 'Missing or invalid "content" in body' });
  }

  const userSlug = (request as any).authUser?.slug;
  const dbSession = await getDbSession(sessionId);

  // Cloud-runtime / cloud-only sessions: the file lives on the cloud device, so
  // relay the write there.
  if ((!dbSession || dbSession.runtime === 'cloud') && cloudConsult(userSlug)) {
    const result = await queryCloudFileWrite(sessionId, filePath, content);
    if (result) {
      if (result.ok) return reply.send({ success: true });
      return reply.status(result.status).send({ error: result.error });
    }
    // Cloud unreachable — fall through to local handling.
  }

  // Ownership check — sessions store slug as userId
  const userCuid = (request as any).authUser?.id;
  const fileOwnerMissing = !dbSession?.userId;
  const fileUserMismatch = dbSession?.userId && userSlug && dbSession.userId !== userSlug && dbSession.userId !== userCuid;
  if (fileOwnerMissing || fileUserMismatch) {
    return reply.status(403).send({ error: 'Access denied' });
  }

  const result = await writeSessionFileContent(sessionId, filePath, content);
  if (!result.ok) {
    return reply.status(result.status).send({ error: result.error });
  }
  return reply.send({ success: true });
};

// ── GET /api/sessions/:sessionId/file/native-path ──
// Returns the absolute on-disk path for a file in the session root so the
// renderer can hand it to Electron's shell.openPath(). No content transfer,
// no size cap — this is path resolution only.

export const fileNativePathRoute = async (
  request: FastifyRequest<{ Params: { sessionId: string }; Querystring: { path?: string } }>,
  reply: FastifyReply,
) => {
  const { sessionId } = request.params;
  const filePath = (request.query as { path?: string }).path;

  if (!filePath) {
    return reply.status(400).send({ error: 'Missing "path" query parameter' });
  }

  const dbSession = await getDbSession(sessionId);
  const userSlug = (request as any).authUser?.slug;
  const userCuid = (request as any).authUser?.id;
  const fileOwnerMissing = !dbSession?.userId;
  const fileUserMismatch = dbSession?.userId && userSlug && dbSession.userId !== userSlug && dbSession.userId !== userCuid;
  if (fileOwnerMissing || fileUserMismatch) {
    return reply.status(403).send({ error: 'Access denied' });
  }

  const roots = await resolveSessionRoots(sessionId);
  if (roots.length === 0) {
    return reply.status(404).send({ error: 'Session not found or no directory set' });
  }

  // Folder-connect sessions look up against folder first, then sandbox — so a
  // skill-generated `report.xlsx` that lives only in sandbox still resolves
  // for the chat pill (and matches the merged sidebar listing).
  let resolved: string | null = null;
  let traversalRejected = 0;
  for (const root of roots) {
    const normalizedRoot = path.resolve(root);
    const candidate = path.resolve(root, filePath);
    const inside = candidate === normalizedRoot || candidate.startsWith(normalizedRoot + path.sep);
    if (!inside) {
      traversalRejected++;
      continue;
    }
    if (fs.existsSync(candidate)) {
      resolved = candidate;
      break;
    }
  }

  if (!resolved) {
    if (traversalRejected === roots.length) {
      return reply.status(403).send({ error: 'Path traversal not allowed' });
    }
    return reply.status(404).send({ error: 'File not found' });
  }

  return reply.send({ absolutePath: resolved });
};

// ── Raw download + zip ──
// Kept under 24 MB so the base64-encoded payload fits the 32 MB cloud relay body
// limit when proxied from the cloud device.
// Download/stream caps (raw bytes — used for images, PDFs, binaries, zips).
// Same local-vs-cloud reasoning as the preview caps above.
export const DOWNLOAD_MAX_LOCAL = 50 * 1024 * 1024;
export const DOWNLOAD_MAX_CLOUD = 24 * 1024 * 1024;

const DOWNLOAD_MIME: Record<string, string> = {
  ...MIME_TYPES,
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ppt: 'application/vnd.ms-powerpoint',
  csv: 'text/csv',
  txt: 'text/plain',
  json: 'application/json',
  zip: 'application/zip',
};

// Read one file as raw bytes (base64) for download — covers every type incl.
// office/binary (unlike readSessionFileContent, which is preview-oriented and
// reads non-binary types as utf-8). Shared by the HTTP route and the relay.
export async function readSessionFileRaw(
  sessionId: string,
  filePath: string,
  maxSize: number = DOWNLOAD_MAX_LOCAL,
): Promise<
  | { ok: true; base64: string; mimeType: string; filename: string }
  | { ok: false; status: number; error: string }
> {
  const roots = await resolveSessionRoots(sessionId);
  if (roots.length === 0) return { ok: false, status: 404, error: 'Session not found or no directory set' };

  let resolved: string | null = null;
  let traversalRejected = 0;
  for (const root of roots) {
    const normalizedRoot = path.resolve(root);
    const candidate = path.resolve(root, filePath);
    const inside = candidate === normalizedRoot || candidate.startsWith(normalizedRoot + path.sep);
    if (!inside) { traversalRejected++; continue; }
    if (fs.existsSync(candidate)) { resolved = candidate; break; }
  }
  if (!resolved) {
    if (traversalRejected === roots.length) return { ok: false, status: 403, error: 'Path traversal not allowed' };
    return { ok: false, status: 404, error: 'File not found' };
  }

  const stats = fs.statSync(resolved);
  if (stats.isDirectory()) return { ok: false, status: 400, error: 'Path is a directory' };
  if (stats.size > maxSize) return { ok: false, status: 413, error: `File too large to download (>${mb(maxSize)})` };

  const buffer = fs.readFileSync(resolved);
  const ext = path.extname(resolved).slice(1).toLowerCase();
  return {
    ok: true,
    base64: buffer.toString('base64'),
    mimeType: DOWNLOAD_MIME[ext] || 'application/octet-stream',
    filename: path.basename(resolved),
  };
}

// Zip every (non-directory) file in the session's roots, preserving structure.
// Returns base64 of the zip. Capped so the proxied base64 fits the relay limit.
export async function zipSessionFiles(
  sessionId: string,
  maxTotal: number = DOWNLOAD_MAX_LOCAL,
): Promise<{ ok: true; base64: string; filename: string } | { ok: false; status: number; error: string }> {
  const listed = await listSessionFileEntries(sessionId);
  if (!listed) return { ok: false, status: 404, error: 'Session not found or no directory set' };
  const fileEntries = listed.files.filter((f) => !f.isDirectory);
  if (fileEntries.length === 0) return { ok: false, status: 404, error: 'No files to download' };

  const roots = await resolveSessionRoots(sessionId);
  const zip = new AdmZip();
  let total = 0;
  for (const entry of fileEntries) {
    for (const root of roots) {
      const normalizedRoot = path.resolve(root);
      const candidate = path.resolve(root, entry.path);
      const inside = candidate === normalizedRoot || candidate.startsWith(normalizedRoot + path.sep);
      if (!inside || !fs.existsSync(candidate)) continue;
      total += fs.statSync(candidate).size;
      if (total > maxTotal) {
        return { ok: false, status: 413, error: `Workspace too large to zip (>${mb(maxTotal)})` };
      }
      const dir = path.dirname(entry.path);
      zip.addLocalFile(candidate, dir === '.' ? '' : dir);
      break;
    }
  }

  const buffer = zip.toBuffer();
  return { ok: true, base64: buffer.toString('base64'), filename: `crux-workspace-${sessionId.slice(0, 8)}.zip` };
}

// ── GET /api/sessions/:sessionId/file/download?path= ── (raw bytes, attachment)
export const downloadFileRoute = async (
  request: FastifyRequest<{ Params: { sessionId: string }; Querystring: { path?: string } }>,
  reply: FastifyReply,
) => {
  const { sessionId } = request.params;
  const filePath = (request.query as { path?: string }).path;
  if (!filePath) return reply.status(400).send({ error: 'Missing "path" query parameter' });

  const userSlug = (request as any).authUser?.slug;
  const dbSession = await getDbSession(sessionId);

  const sendBytes = (base64: string, mimeType: string, filename: string) =>
    reply
      .header('Content-Type', mimeType)
      .header('Content-Disposition', `attachment; filename="${filename.replace(/"/g, '')}"`)
      .send(Buffer.from(base64, 'base64'));

  if ((!dbSession || dbSession.runtime === 'cloud') && cloudConsult(userSlug)) {
    const remote = await queryCloudFileDownload(sessionId, filePath);
    if (remote && remote.ok) return sendBytes(remote.base64, remote.mimeType, remote.filename);
    if (remote && !remote.ok) return reply.status(remote.status).send({ error: remote.error });
  }

  const userCuid = (request as any).authUser?.id;
  const fileOwnerMissing = !dbSession?.userId;
  const fileUserMismatch = dbSession?.userId && userSlug && dbSession.userId !== userSlug && dbSession.userId !== userCuid;
  if (fileOwnerMissing || fileUserMismatch) return reply.status(403).send({ error: 'Access denied' });

  const raw = await readSessionFileRaw(sessionId, filePath);
  if (!raw.ok) return reply.status(raw.status).send({ error: raw.error });
  return sendBytes(raw.base64, raw.mimeType, raw.filename);
};

// ── GET /api/sessions/:sessionId/files/zip ── (whole workspace as a zip)
export const zipFilesRoute = async (
  request: FastifyRequest<{ Params: { sessionId: string } }>,
  reply: FastifyReply,
) => {
  const { sessionId } = request.params;
  const userSlug = (request as any).authUser?.slug;
  const dbSession = await getDbSession(sessionId);

  const sendZip = (base64: string, filename: string) =>
    reply
      .header('Content-Type', 'application/zip')
      .header('Content-Disposition', `attachment; filename="${filename}"`)
      .send(Buffer.from(base64, 'base64'));

  if ((!dbSession || dbSession.runtime === 'cloud') && cloudConsult(userSlug)) {
    const remote = await queryCloudFilesZip(sessionId);
    if (remote && remote.ok) return sendZip(remote.base64, remote.filename);
    if (remote && !remote.ok) return reply.status(remote.status).send({ error: remote.error });
  }

  const userCuid = (request as any).authUser?.id;
  const fileOwnerMissing = !dbSession?.userId;
  const fileUserMismatch = dbSession?.userId && userSlug && dbSession.userId !== userSlug && dbSession.userId !== userCuid;
  if (fileOwnerMissing || fileUserMismatch) return reply.status(403).send({ error: 'Access denied' });

  const zipped = await zipSessionFiles(sessionId);
  if (!zipped.ok) return reply.status(zipped.status).send({ error: zipped.error });
  return sendZip(zipped.base64, zipped.filename);
};

// ── Create file / folder (manual, from the Explorer) ──

type CreateResult = { ok: true } | { ok: false; status: number; error: string };

const isValidEntryName = (name: string): boolean =>
  !!name && !name.includes('\0') && name !== '.' && name !== '..';

// Resolve a NEW entry path against the session's primary root (connected folder
// if any, else the sandbox) with a traversal guard + per-segment validation.
async function resolveNewEntryPath(
  sessionId: string,
  relPath: string,
): Promise<{ ok: true; abs: string } | { ok: false; status: number; error: string }> {
  const roots = await resolveSessionRoots(sessionId);
  if (roots.length === 0) return { ok: false, status: 404, error: 'Session not found or no directory set' };

  const root = roots[0];
  const normalizedRoot = path.resolve(root);
  const candidate = path.resolve(root, relPath);
  const inside = candidate === normalizedRoot || candidate.startsWith(normalizedRoot + path.sep);
  if (!inside) return { ok: false, status: 403, error: 'Path traversal not allowed' };
  if (candidate === normalizedRoot) return { ok: false, status: 400, error: 'Invalid name' };

  const segments = relPath.split(/[\\/]/).filter(Boolean);
  if (segments.length === 0 || !segments.every(isValidEntryName)) {
    return { ok: false, status: 400, error: 'Invalid name' };
  }
  return { ok: true, abs: candidate };
}

export async function createSessionFile(sessionId: string, relPath: string): Promise<CreateResult> {
  const resolved = await resolveNewEntryPath(sessionId, relPath);
  if (!resolved.ok) return resolved;
  if (fs.existsSync(resolved.abs)) {
    return { ok: false, status: 409, error: 'A file or folder with that name already exists' };
  }
  try {
    fs.mkdirSync(path.dirname(resolved.abs), { recursive: true });
    fs.writeFileSync(resolved.abs, '', { flag: 'wx' });
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'EEXIST') {
      return { ok: false, status: 409, error: 'A file or folder with that name already exists' };
    }
    return { ok: false, status: 500, error: 'Failed to create file' };
  }
  return { ok: true };
}

export async function createSessionFolder(sessionId: string, relPath: string): Promise<CreateResult> {
  const resolved = await resolveNewEntryPath(sessionId, relPath);
  if (!resolved.ok) return resolved;
  if (fs.existsSync(resolved.abs)) {
    return { ok: false, status: 409, error: 'A file or folder with that name already exists' };
  }
  try {
    fs.mkdirSync(resolved.abs, { recursive: true });
  } catch {
    return { ok: false, status: 500, error: 'Failed to create folder' };
  }
  return { ok: true };
}

// POST /api/sessions/:sessionId/{file,folder}/create  body: { path }
const makeCreateRoute = (kind: 'file' | 'folder') => async (
  request: FastifyRequest<{ Params: { sessionId: string }; Body: { path?: string } }>,
  reply: FastifyReply,
) => {
  const { sessionId } = request.params;
  const relPath = request.body?.path;
  if (!relPath || typeof relPath !== 'string') {
    return reply.status(400).send({ error: 'Missing "path" in body' });
  }

  const userSlug = (request as any).authUser?.slug;
  const dbSession = await getDbSession(sessionId);

  // Cloud session: create on the cloud device.
  if ((!dbSession || dbSession.runtime === 'cloud') && cloudConsult(userSlug)) {
    const remote = await queryCloudCreate(sessionId, relPath, kind);
    if (remote) {
      if (remote.ok) return reply.send({ success: true });
      return reply.status(remote.status).send({ error: remote.error });
    }
  }

  const userCuid = (request as any).authUser?.id;
  const fileOwnerMissing = !dbSession?.userId;
  const fileUserMismatch = dbSession?.userId && userSlug && dbSession.userId !== userSlug && dbSession.userId !== userCuid;
  if (fileOwnerMissing || fileUserMismatch) return reply.status(403).send({ error: 'Access denied' });

  const result = kind === 'file'
    ? await createSessionFile(sessionId, relPath)
    : await createSessionFolder(sessionId, relPath);
  if (!result.ok) return reply.status(result.status).send({ error: result.error });
  return reply.send({ success: true });
};

export const createFileRoute = makeCreateRoute('file');
export const createFolderRoute = makeCreateRoute('folder');

// ── Rename a file/folder ──

export async function renameSessionEntry(
  sessionId: string,
  fromRel: string,
  toRel: string,
): Promise<CreateResult> {
  const roots = await resolveSessionRoots(sessionId);
  if (roots.length === 0) return { ok: false, status: 404, error: 'Session not found or no directory set' };

  const root = roots[0];
  const normalizedRoot = path.resolve(root);
  const fromAbs = path.resolve(root, fromRel);
  const toAbs = path.resolve(root, toRel);
  const fromInside = fromAbs === normalizedRoot || fromAbs.startsWith(normalizedRoot + path.sep);
  const toInside = toAbs === normalizedRoot || toAbs.startsWith(normalizedRoot + path.sep);
  if (!fromInside || !toInside) return { ok: false, status: 403, error: 'Path traversal not allowed' };
  if (toAbs === normalizedRoot) return { ok: false, status: 400, error: 'Invalid name' };

  const segments = toRel.split(/[\\/]/).filter(Boolean);
  if (segments.length === 0 || !segments.every(isValidEntryName)) {
    return { ok: false, status: 400, error: 'Invalid name' };
  }

  if (!fs.existsSync(fromAbs)) return { ok: false, status: 404, error: 'File not found' };
  // Allow a pure case-change rename on case-insensitive filesystems (from === to
  // by inode); otherwise reject an existing target.
  if (fs.existsSync(toAbs) && path.resolve(fromAbs) !== path.resolve(toAbs)) {
    return { ok: false, status: 409, error: 'A file or folder with that name already exists' };
  }
  try {
    fs.mkdirSync(path.dirname(toAbs), { recursive: true });
    fs.renameSync(fromAbs, toAbs);
  } catch {
    return { ok: false, status: 500, error: 'Failed to rename' };
  }
  return { ok: true };
}

// POST /api/sessions/:sessionId/entry/rename  body: { from, to }
export const renameEntryRoute = async (
  request: FastifyRequest<{ Params: { sessionId: string }; Body: { from?: string; to?: string } }>,
  reply: FastifyReply,
) => {
  const { sessionId } = request.params;
  const from = request.body?.from;
  const to = request.body?.to;
  if (!from || !to || typeof from !== 'string' || typeof to !== 'string') {
    return reply.status(400).send({ error: 'Missing "from" or "to" in body' });
  }

  const userSlug = (request as any).authUser?.slug;
  const dbSession = await getDbSession(sessionId);

  if ((!dbSession || dbSession.runtime === 'cloud') && cloudConsult(userSlug)) {
    const remote = await queryCloudRename(sessionId, from, to);
    if (remote) {
      if (remote.ok) return reply.send({ success: true });
      return reply.status(remote.status).send({ error: remote.error });
    }
  }

  const userCuid = (request as any).authUser?.id;
  const fileOwnerMissing = !dbSession?.userId;
  const fileUserMismatch = dbSession?.userId && userSlug && dbSession.userId !== userSlug && dbSession.userId !== userCuid;
  if (fileOwnerMissing || fileUserMismatch) return reply.status(403).send({ error: 'Access denied' });

  const result = await renameSessionEntry(sessionId, from, to);
  if (!result.ok) return reply.status(result.status).send({ error: result.error });
  return reply.send({ success: true });
};

// ── Delete a file/folder ──

export async function deleteSessionEntry(sessionId: string, relPath: string): Promise<CreateResult> {
  const roots = await resolveSessionRoots(sessionId);
  if (roots.length === 0) return { ok: false, status: 404, error: 'Session not found or no directory set' };

  const root = roots[0];
  const normalizedRoot = path.resolve(root);
  const candidate = path.resolve(root, relPath);
  // Must be strictly INSIDE the root — never the root itself.
  if (!candidate.startsWith(normalizedRoot + path.sep)) {
    return { ok: false, status: 403, error: 'Path traversal not allowed' };
  }
  if (!fs.existsSync(candidate)) return { ok: false, status: 404, error: 'File not found' };
  try {
    fs.rmSync(candidate, { recursive: true, force: true });
  } catch {
    return { ok: false, status: 500, error: 'Failed to delete' };
  }
  return { ok: true };
}

// POST /api/sessions/:sessionId/entry/delete  body: { path }
export const deleteEntryRoute = async (
  request: FastifyRequest<{ Params: { sessionId: string }; Body: { path?: string } }>,
  reply: FastifyReply,
) => {
  const { sessionId } = request.params;
  const relPath = request.body?.path;
  if (!relPath || typeof relPath !== 'string') {
    return reply.status(400).send({ error: 'Missing "path" in body' });
  }

  const userSlug = (request as any).authUser?.slug;
  const dbSession = await getDbSession(sessionId);

  if ((!dbSession || dbSession.runtime === 'cloud') && cloudConsult(userSlug)) {
    const remote = await queryCloudDelete(sessionId, relPath);
    if (remote) {
      if (remote.ok) return reply.send({ success: true });
      return reply.status(remote.status).send({ error: remote.error });
    }
  }

  const userCuid = (request as any).authUser?.id;
  const fileOwnerMissing = !dbSession?.userId;
  const fileUserMismatch = dbSession?.userId && userSlug && dbSession.userId !== userSlug && dbSession.userId !== userCuid;
  if (fileOwnerMissing || fileUserMismatch) return reply.status(403).send({ error: 'Access denied' });

  const result = await deleteSessionEntry(sessionId, relPath);
  if (!result.ok) return reply.status(result.status).send({ error: result.error });
  return reply.send({ success: true });
};
