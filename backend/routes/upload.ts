// routes/upload.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { getUserPaths } from '../config.js';
import { getSession as smGetSession } from '../services/session/sessionManager.js';
import { saveUploadedImage, getUploadedImageFromDb } from '../services/browser-extension/extensionDb.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('UPLOAD');

const ALLOWED_MIME_TYPES: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
};

// Sandbox mode allows additional safe document types but blocks executables
const SANDBOX_ALLOWED_MIME_TYPES: Record<string, string> = {
  ...ALLOWED_MIME_TYPES,
  'application/pdf': '.pdf',
  'text/plain': '.txt',
  'text/csv': '.csv',
  'text/markdown': '.md',
  'application/json': '.json',
  'application/xml': '.xml',
  'text/xml': '.xml',
  'text/html': '.html',
  'text/css': '.css',
  'text/javascript': '.js',
  'application/javascript': '.js',
  'application/typescript': '.ts',
  'application/zip': '.zip',
  'application/gzip': '.gz',
  'audio/mpeg': '.mp3',
  'audio/wav': '.wav',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
};

// Dangerous extensions blocked even if MIME type is spoofed
const BLOCKED_EXTENSIONS = new Set([
  '.exe', '.bat', '.cmd', '.com', '.msi', '.scr', '.pif',
  '.sh', '.bash', '.csh', '.ksh', '.zsh',
  '.ps1', '.psm1', '.psd1', '.vbs', '.vbe', '.wsf', '.wsh',
  '.dll', '.sys', '.drv', '.ocx',
  '.reg', '.inf', '.lnk',
]);

// Upload directory is now per-user — created by ensureUserDataDir on start-session

export interface UploadedImage {
  id: string;
  filename: string;
  originalName: string;
  mimeType: string;
  path: string;
  size: number;
  isImage: boolean;
  sandboxFilePath?: string | null;
}

// In-memory store for upload metadata (could move to database if needed)
const uploadedImages = new Map<string, UploadedImage>();

export const getUploadedImage = (id: string): UploadedImage | undefined => {
  return uploadedImages.get(id);
};

export const uploadImageRoute = async (
  req: FastifyRequest,
  reply: FastifyReply
) => {
  try {
    const data = await req.file();

    if (!data) {
      return reply.code(400).send({ error: 'No file uploaded' });
    }

    // Check if this is a sandbox session (allows all file types)
    const sessionIdField = data.fields?.sessionId;
    const sessionId = sessionIdField && 'value' in sessionIdField
      ? (sessionIdField as any).value as string
      : undefined;
    const sessionState = sessionId ? smGetSession(sessionId) : undefined;
    // If no sessionId (new chat) or session is sandbox mode → allow all file types
    // New chats always start in sandbox mode, so default to permissive
    const isSandbox = sessionId
      ? !!(sessionState?.isSandboxMode && sessionState?.sandboxPath)
      : true;

    const isImage = !!ALLOWED_MIME_TYPES[data.mimetype];

    // Block dangerous file extensions regardless of mode
    const fileExt = path.extname(data.filename).toLowerCase();
    if (BLOCKED_EXTENSIONS.has(fileExt)) {
      return reply.code(400).send({
        error: `File type "${fileExt}" is not allowed for security reasons`,
      });
    }

    // Validate MIME type based on mode
    // In sandbox mode, allow all non-dangerous files (dangerous extensions already blocked above).
    // Browsers often misdetect MIME types (e.g. .ts → video/mp2t), so we rely on extension blocking.
    if (!isSandbox && !isImage) {
      return reply.code(400).send({
        error: `Invalid file type. Allowed: ${Object.keys(ALLOWED_MIME_TYPES).join(', ')}`,
      });
    }

    const id = randomUUID();
    const ext = ALLOWED_MIME_TYPES[data.mimetype] || path.extname(data.filename) || '';
    const uniqueName = `${id}${ext}`;
    const buffer = await data.toBuffer();

    let filePath: string;
    let sandboxFilePath: string | null = null;

    // Always save a persistent copy to the uploads directory so files
    // survive sandbox cleanup and can be served for historical sessions.
    const username = (req as any).authUser?.slug;
    if (!username) return reply.code(401).send({ error: 'Authentication required' });
    const uploadsDir = getUserPaths(username).uploadsPath;
    if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
    filePath = path.join(uploadsDir, uniqueName);
    fs.writeFileSync(filePath, buffer);

    if (isSandbox && sessionState?.sandboxPath) {
      // Sandbox mode: also write to sandbox directory so the agent can access the file
      fs.mkdirSync(sessionState.sandboxPath, { recursive: true });
      sandboxFilePath = path.join(sessionState.sandboxPath, data.filename);
      fs.writeFileSync(sandboxFilePath, buffer);
      log.debug(`Saved to sandbox: ${sandboxFilePath}`);
    }

    const uploadedImage: UploadedImage = {
      id,
      filename: uniqueName,
      originalName: data.filename,
      mimeType: data.mimetype,
      path: filePath,
      size: buffer.length,
      isImage,
      sandboxFilePath,
    };

    // Store metadata in-memory (cache) and in DB (persistent)
    uploadedImages.set(id, uploadedImage);
    if (username) {
      try {
        saveUploadedImage(username, {
          id,
          filename: uniqueName,
          originalName: data.filename,
          mimeType: data.mimetype,
          path: filePath,
          size: buffer.length,
          createdAt: new Date().toISOString(),
        });
      } catch (err) {
        log.warn('Failed to persist upload metadata to DB:', (err as Error).message);
      }
    }

    log.info(`Saved: ${uniqueName} (${data.mimetype}, ${buffer.length} bytes, image: ${isImage})`);

    return {
      success: true,
      ...uploadedImage,
    };
  } catch (error) {
    log.error('Upload failed:', error);
    return reply.code(500).send({ error: 'Upload failed' });
  }
};

/**
 * GET /api/upload/image/:id — serve an uploaded file by its UUID.
 * Looks up in-memory cache first, then falls back to the extension DB.
 * Returns the raw file with correct Content-Type for display in <img> tags.
 */
export const getImageRoute = async (
  req: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply
) => {
  const { id } = req.params;
  const username = (req as any).authUser?.slug;

  let image = uploadedImages.get(id);

  // Fall back to DB
  if (!image && username) {
    const dbImage = getUploadedImageFromDb(username, id);
    if (dbImage) {
      image = {
        id: dbImage.id,
        filename: dbImage.filename,
        originalName: dbImage.originalName,
        mimeType: dbImage.mimeType,
        path: dbImage.path,
        size: dbImage.size,
        isImage: true,
      };
      uploadedImages.set(id, image);
    }
  }

  if (!image) {
    return reply.code(404).send({ error: 'Image not found' });
  }

  if (!fs.existsSync(image.path)) {
    return reply.code(404).send({ error: 'Image file missing from disk' });
  }

  const buffer = fs.readFileSync(image.path);
  return reply
    .header('Content-Type', image.mimeType)
    .header('Content-Disposition', `inline; filename="${image.originalName}"`)
    .header('Cache-Control', 'private, max-age=86400')
    .send(buffer);
};

/**
 * Read an uploaded image and return as base64.
 * Falls back to DB lookup if not in memory (after restart).
 */
/**
 * Register a generated image in the in-memory cache and DB so it can be
 * served via the existing GET /api/upload/image/:id route.
 */
export const registerGeneratedImage = (
  id: string,
  filename: string,
  filePath: string,
  mimeType: string,
  size: number,
  username: string,
): void => {
  const image: UploadedImage = {
    id,
    filename,
    originalName: `generated-${id}.png`,
    mimeType,
    path: filePath,
    size,
    isImage: true,
  };
  uploadedImages.set(id, image);
  try {
    saveUploadedImage(username, {
      id,
      filename,
      originalName: image.originalName,
      mimeType,
      path: filePath,
      size,
      createdAt: new Date().toISOString(),
    });
  } catch (err) {
    log.warn('Failed to persist generated image metadata to DB:', (err as Error).message);
  }
  log.info(`Registered generated image: ${id} (${mimeType}, ${size} bytes)`);
};

export const getImageAsBase64 = async (id: string, username?: string): Promise<{ data: string; mimeType: string } | null> => {
  let image = uploadedImages.get(id);

  // Fall back to DB
  if (!image && username) {
    const dbImage = getUploadedImageFromDb(username, id);
    if (dbImage) {
      image = {
        id: dbImage.id,
        filename: dbImage.filename,
        originalName: dbImage.originalName,
        mimeType: dbImage.mimeType,
        path: dbImage.path,
        size: dbImage.size,
        isImage: true,
      };
      uploadedImages.set(id, image);
    }
  }

  if (!image) {
    log.warn(`Image not found: ${id}`);
    return null;
  }

  if (!fs.existsSync(image.path)) {
    log.warn(`Image file missing: ${image.path}`);
    return null;
  }

  const buffer = fs.readFileSync(image.path);
  return {
    data: buffer.toString('base64'),
    mimeType: image.mimeType,
  };
};
