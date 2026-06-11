// routes/upload.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
// @ts-ignore — ffprobe-static has no type declarations
import ffprobePath from 'ffprobe-static';
import { getUserPaths } from '../config.js';
import { getSession as smGetSession } from '../services/session/sessionManager.js';
import { saveUploadedImage, getUploadedImageFromDb } from '../services/browser-extension/extensionDb.js';
import { isCloudDevice } from '../config/deviceKind.js';
import { hasActiveCloudPairing } from '../services/cloud/deviceSync.js';
import { queryCloudImage } from '../services/cloud/remoteQueryRelay.js';
import { createLogger } from '../utils/logger.js';
import type { UploadedImage } from '../types/routes.js';

const log = createLogger('UPLOAD');
const execFileAsync = promisify(execFile);

// ── Timing ──
const UPLOAD_CACHE_MAX_AGE_SECONDS = 86_400;

const ALLOWED_MIME_TYPES: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
};

const ALLOWED_VIDEO_MIME_TYPES: Record<string, string> = {
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/mpeg': '.mpeg',
};

const ALLOWED_AUDIO_MIME_TYPES: Record<string, string> = {
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/wav': '.wav',
};

// Combined media types (video + audio) for upload validation
const ALLOWED_MEDIA_MIME_TYPES: Record<string, string> = {
  ...ALLOWED_VIDEO_MIME_TYPES,
  ...ALLOWED_AUDIO_MIME_TYPES,
};

const MAX_VIDEO_FILE_SIZE = 30 * 1024 * 1024;
const MAX_AUDIO_FILE_SIZE = 10 * 1024 * 1024;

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

// Solves the WhatsApp audio-in-mp4 problem where MIME says video/mp4 but file has no video track.
async function probeMediaStreams(filePath: string): Promise<{ hasVideo: boolean; hasAudio: boolean }> {
  try {
    const { stdout } = await execFileAsync(ffprobePath.path, [
      '-v', 'quiet',
      '-print_format', 'json',
      '-show_streams',
      filePath,
    ], { timeout: 10000 });

    const result = JSON.parse(stdout);
    const streams: Array<{ codec_type: string }> = result.streams || [];
    const hasVideo = streams.some(stream => stream.codec_type === 'video');
    const hasAudio = streams.some(stream => stream.codec_type === 'audio');
    return { hasVideo, hasAudio };
  } catch (err) {
    log.warn(`ffprobe failed for ${filePath}: ${(err as Error).message}. Falling back to MIME type.`);
    return { hasVideo: false, hasAudio: false };
  }
}

export type { UploadedImage } from '../types/routes.js';

// Per-user in-memory cache for upload metadata — keyed by username then image ID
const uploadedImagesByUser = new Map<string, Map<string, UploadedImage>>();

const getUserImageCache = (username: string): Map<string, UploadedImage> => {
  let cache = uploadedImagesByUser.get(username);
  if (!cache) {
    cache = new Map();
    uploadedImagesByUser.set(username, cache);
  }
  return cache;
};

export const getUploadedImage = (id: string, username?: string): UploadedImage | undefined => {
  if (!username) return undefined;
  return getUserImageCache(username).get(id);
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

    const sessionIdField = data.fields?.sessionId;
    const sessionId = sessionIdField && 'value' in sessionIdField
      ? (sessionIdField as any).value as string
      : undefined;
    const sessionState = sessionId ? smGetSession(sessionId) : undefined;

    // A client-supplied sessionId must belong to the caller — otherwise an authed
    // user could target another user's sandbox by guessing their sessionId.
    // Sessions store slug as userId; authUser carries both slug and cuid.
    if (sessionState) {
      const userSlug = (req as any).authUser?.slug;
      const userCuid = (req as any).authUser?.id;
      const sessionOwnerMismatch = sessionState.userId && userSlug
        && sessionState.userId !== userSlug && sessionState.userId !== userCuid;
      if (sessionOwnerMismatch) {
        return reply.code(403).send({ error: 'Access denied' });
      }
    }

    // If no sessionId (new chat) or session is sandbox mode → allow all file types
    // New chats always start in sandbox mode, so default to permissive
    const isSandbox = sessionId
      ? !!(sessionState?.isSandboxMode && sessionState?.sandboxPath)
      : true;

    const isImage = !!ALLOWED_MIME_TYPES[data.mimetype];
    const isVideo = !!ALLOWED_VIDEO_MIME_TYPES[data.mimetype];
    const isAudio = !!ALLOWED_AUDIO_MIME_TYPES[data.mimetype];
    const isMedia = isVideo || isAudio;

    // Block dangerous file extensions regardless of mode
    const fileExt = path.extname(data.filename).toLowerCase();
    if (BLOCKED_EXTENSIONS.has(fileExt)) {
      return reply.code(400).send({
        error: `File type "${fileExt}" is not allowed for security reasons`,
      });
    }

    // Images and media (video/audio) are allowed in all modes.
    // In sandbox mode, allow all non-dangerous files (dangerous extensions already blocked above).
    // Browsers often misdetect MIME types (e.g. .ts → video/mp2t), so we rely on extension blocking.
    if (!isSandbox && !isImage && !isMedia) {
      return reply.code(400).send({
        error: `Invalid file type. Allowed: images, video (${Object.keys(ALLOWED_VIDEO_MIME_TYPES).join(', ')}), audio (${Object.keys(ALLOWED_AUDIO_MIME_TYPES).join(', ')})`,
      });
    }

    const id = randomUUID();
    const ext = ALLOWED_MIME_TYPES[data.mimetype] || ALLOWED_MEDIA_MIME_TYPES[data.mimetype] || path.extname(data.filename) || '';
    const uniqueName = `${id}${ext}`;
    const buffer = await data.toBuffer();

    if (isVideo && buffer.length > MAX_VIDEO_FILE_SIZE) {
      return reply.code(400).send({
        error: `Video file too large (${(buffer.length / 1024 / 1024).toFixed(1)}MB). Maximum allowed: ${MAX_VIDEO_FILE_SIZE / 1024 / 1024}MB`,
      });
    }
    if (isAudio && buffer.length > MAX_AUDIO_FILE_SIZE) {
      return reply.code(400).send({
        error: `Audio file too large (${(buffer.length / 1024 / 1024).toFixed(1)}MB). Maximum allowed: ${MAX_AUDIO_FILE_SIZE / 1024 / 1024}MB`,
      });
    }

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

    // For media files with video MIME type, use ffprobe to detect actual streams.
    // Solves audio-only .mp4 files (e.g., WhatsApp voice notes) being misclassified as video.
    let finalIsVideo = isVideo;
    let finalIsAudio = isAudio;

    if (isMedia) {
      const streams = await probeMediaStreams(filePath);
      if (isVideo && !streams.hasVideo && streams.hasAudio) {
        // MIME says video but file has no video track — it's actually audio
        finalIsVideo = false;
        finalIsAudio = true;
        log.info(`ffprobe: "${data.filename}" is audio-only despite video/mp4 MIME type`);
      } else if (isVideo && streams.hasVideo) {
        log.debug(`ffprobe: "${data.filename}" confirmed as video`);
      } else if (isAudio) {
        log.debug(`ffprobe: "${data.filename}" confirmed as audio`);
      }

      // Re-check size limit if reclassified from video to audio
      if (finalIsAudio && !isAudio && buffer.length > MAX_AUDIO_FILE_SIZE) {
        // Clean up already-saved file
        fs.unlinkSync(filePath);
        return reply.code(400).send({
          error: `Audio file too large (${(buffer.length / 1024 / 1024).toFixed(1)}MB). Maximum allowed: ${MAX_AUDIO_FILE_SIZE / 1024 / 1024}MB`,
        });
      }
    }

    if (isSandbox && sessionState?.sandboxPath) {
      // Sandbox mode: also write to sandbox directory so the agent can access the file.
      // basename() strips any directory parts from the client filename; the
      // containment check is belt-and-suspenders against traversal escaping the sandbox.
      const sandboxRoot = path.resolve(sessionState.sandboxPath);
      const candidate = path.resolve(sandboxRoot, path.basename(data.filename));
      const insideSandbox = candidate === sandboxRoot || candidate.startsWith(sandboxRoot + path.sep);
      if (!insideSandbox) {
        return reply.code(400).send({ error: 'Invalid filename' });
      }
      fs.mkdirSync(sandboxRoot, { recursive: true });
      sandboxFilePath = candidate;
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
      isVideo: finalIsVideo,
      isAudio: finalIsAudio,
      sandboxFilePath,
    };

    getUserImageCache(username).set(id, uploadedImage);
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

    const mediaLabel = finalIsVideo ? ', video' : finalIsAudio ? ', audio' : isImage ? ', image' : '';
    log.info(`Saved: ${uniqueName} (${data.mimetype}, ${buffer.length} bytes${mediaLabel})`);

    return {
      success: true,
      ...uploadedImage,
    };
  } catch (error) {
    log.error('Upload failed:', error);
    return reply.code(500).send({ error: 'Upload failed' });
  }
};

// GET /api/upload/image/:id — serve an uploaded file by its UUID.
export const getImageRoute = async (
  req: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply
) => {
  const { id } = req.params;
  const username = (req as any).authUser?.slug;

  if (!username) {
    return reply.code(401).send({ error: 'Authentication required' });
  }

  let image = getUserImageCache(username).get(id);

  if (!image) {
    const dbImage = getUploadedImageFromDb(username, id);
    if (dbImage) {
      image = {
        id: dbImage.id,
        filename: dbImage.filename,
        originalName: dbImage.originalName,
        mimeType: dbImage.mimeType,
        path: dbImage.path,
        size: dbImage.size,
        isImage: dbImage.mimeType.startsWith('image/'),
        isVideo: dbImage.mimeType.startsWith('video/'),
        isAudio: dbImage.mimeType.startsWith('audio/'),
      };
      getUserImageCache(username).set(id, image);
    }
  }

  if (!image) {
    // Cloud mode: the agent generated this image on the paired cloud device,
    // so its bytes never landed on this disk. Proxy-fetch them from the cloud.
    if (!isCloudDevice() && hasActiveCloudPairing(username)) {
      const remote = await queryCloudImage(id);
      if (remote) {
        const buffer = Buffer.from(remote.data, 'base64');
        return reply
          .header('Content-Type', remote.mimeType)
          .header('Cache-Control', `private, max-age=${UPLOAD_CACHE_MAX_AGE_SECONDS}`)
          .send(buffer);
      }
    }
    return reply.code(404).send({ error: 'File not found' });
  }

  if (!fs.existsSync(image.path)) {
    return reply.code(404).send({ error: 'File missing from disk' });
  }

  const buffer = fs.readFileSync(image.path);
  return reply
    .header('Content-Type', image.mimeType)
    .header('Content-Disposition', `inline; filename="${image.originalName}"`)
    .header('Cache-Control', `private, max-age=${UPLOAD_CACHE_MAX_AGE_SECONDS}`)
    .send(buffer);
};

// Register a generated image in the in-memory cache and DB so it can be
// served via the existing GET /api/upload/image/:id route.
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
    isVideo: false,
    isAudio: false,
  };
  getUserImageCache(username).set(id, image);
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
  if (!username) {
    log.warn(`getImageAsBase64 called without username for id: ${id}`);
    return null;
  }

  let image = getUserImageCache(username).get(id);

  if (!image) {
    const dbImage = getUploadedImageFromDb(username, id);
    if (dbImage) {
      image = {
        id: dbImage.id,
        filename: dbImage.filename,
        originalName: dbImage.originalName,
        mimeType: dbImage.mimeType,
        path: dbImage.path,
        size: dbImage.size,
        isImage: dbImage.mimeType.startsWith('image/'),
        isVideo: dbImage.mimeType.startsWith('video/'),
        isAudio: dbImage.mimeType.startsWith('audio/'),
      };
      getUserImageCache(username).set(id, image);
    }
  }

  if (!image) {
    log.warn(`File not found: ${id}`);
    return null;
  }

  if (!fs.existsSync(image.path)) {
    log.warn(`File missing: ${image.path}`);
    return null;
  }

  const buffer = fs.readFileSync(image.path);
  return {
    data: buffer.toString('base64'),
    mimeType: image.mimeType,
  };
};
