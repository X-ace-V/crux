// routes/files.ts — Project file listing and reading API
import type { FastifyRequest, FastifyReply } from 'fastify';
import fs from 'fs';
import path from 'path';
import ignore from 'ignore';
import { getSession } from '../services/session/sessionManager.js';
import { getSession as getDbSession } from '../services/storage/database.js';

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

// Checks in-memory first, then falls back to DB so files are available even before the server has started on resume.
//
// Priority is folderPath > sandboxPath: in folder-connect mode the session has
// BOTH (a sandbox directory is still created to hold generated/uploaded assets)
// but the user's intent is "show me the connected folder," so we walk that.
// In sandbox-only mode folderPath is null and we fall through to sandboxPath.
async function resolveSessionRoot(sessionId: string): Promise<string | null> {
  const memSession = getSession(sessionId);
  if (memSession) return memSession.folderPath || memSession.sandboxPath || null;

  const dbSession = await getDbSession(sessionId);
  if (dbSession) return dbSession.folderPath || dbSession.sandboxPath || null;

  return null;
}

// ── GET /api/sessions/:sessionId/files ──

export const listFilesRoute = async (
  request: FastifyRequest<{ Params: { sessionId: string } }>,
  reply: FastifyReply,
) => {
  const { sessionId } = request.params;

  // Ownership check — sessions store slug as userId
  const dbSession = await getDbSession(sessionId);
  const userSlug = (request as any).authUser?.slug;
  const userCuid = (request as any).authUser?.id;
  const fileOwnerMissing = !dbSession?.userId;
  const fileUserMismatch = dbSession?.userId && userSlug && dbSession.userId !== userSlug && dbSession.userId !== userCuid;
  if (fileOwnerMissing || fileUserMismatch) {
    return reply.status(403).send({ error: 'Access denied' });
  }

  const rootDir = await resolveSessionRoot(sessionId);

  if (!rootDir) {
    return reply.status(404).send({ error: 'Session not found or no directory set' });
  }

  if (!fs.existsSync(rootDir)) {
    return reply.status(404).send({ error: 'Directory does not exist' });
  }

  const ig = ignore();
  const gitignorePath = path.join(rootDir, '.gitignore');
  try {
    if (fs.existsSync(gitignorePath)) {
      const gitignoreContent = fs.readFileSync(gitignorePath, 'utf-8');
      ig.add(gitignoreContent);
    }
  } catch {
    // ignore read errors
  }

  const files: FileEntry[] = [];
  const truncated = listFilesRecursive(rootDir, ig, rootDir, 0, files);

  return reply.send({
    files,
    truncated,
  });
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

const MAX_FILE_SIZE = 5 * 1024 * 1024;

export const readFileRoute = async (
  request: FastifyRequest<{ Params: { sessionId: string }; Querystring: { path?: string } }>,
  reply: FastifyReply,
) => {
  const { sessionId } = request.params;
  const filePath = (request.query as { path?: string }).path;

  if (!filePath) {
    return reply.status(400).send({ error: 'Missing "path" query parameter' });
  }

  // Ownership check — sessions store slug as userId
  const dbSession = await getDbSession(sessionId);
  const userSlug = (request as any).authUser?.slug;
  const userCuid = (request as any).authUser?.id;
  const fileOwnerMissing = !dbSession?.userId;
  const fileUserMismatch = dbSession?.userId && userSlug && dbSession.userId !== userSlug && dbSession.userId !== userCuid;
  if (fileOwnerMissing || fileUserMismatch) {
    return reply.status(403).send({ error: 'Access denied' });
  }

  const rootDir = await resolveSessionRoot(sessionId);
  if (!rootDir) {
    return reply.status(404).send({ error: 'Session not found or no directory set' });
  }

  // Path traversal protection
  const resolved = path.resolve(rootDir, filePath);
  const normalizedRoot = path.resolve(rootDir);
  if (!resolved.startsWith(normalizedRoot + path.sep) && resolved !== normalizedRoot) {
    return reply.status(403).send({ error: 'Path traversal not allowed' });
  }

  if (!fs.existsSync(resolved)) {
    return reply.status(404).send({ error: 'File not found' });
  }

  const stats = fs.statSync(resolved);
  if (stats.isDirectory()) {
    return reply.status(400).send({ error: 'Path is a directory' });
  }

  if (stats.size > MAX_FILE_SIZE) {
    return reply.status(413).send({ error: 'File too large (>5MB)' });
  }

  const ext = path.extname(resolved).slice(1).toLowerCase();
  const isBinary = BINARY_EXTENSIONS.has(ext);

  if (isBinary) {
    const buffer = fs.readFileSync(resolved);
    const mimeType = MIME_TYPES[ext] || 'application/octet-stream';
    return reply.send({
      content: buffer.toString('base64'),
      encoding: 'base64',
      mimeType,
    });
  }

  const content = fs.readFileSync(resolved, 'utf-8');
  return reply.send({
    content,
    encoding: 'utf-8',
    mimeType: 'text/plain',
  });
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

  const rootDir = await resolveSessionRoot(sessionId);
  if (!rootDir) {
    return reply.status(404).send({ error: 'Session not found or no directory set' });
  }

  const resolved = path.resolve(rootDir, filePath);
  const normalizedRoot = path.resolve(rootDir);
  if (!resolved.startsWith(normalizedRoot + path.sep) && resolved !== normalizedRoot) {
    return reply.status(403).send({ error: 'Path traversal not allowed' });
  }

  if (!fs.existsSync(resolved)) {
    return reply.status(404).send({ error: 'File not found' });
  }

  return reply.send({ absolutePath: resolved });
};
