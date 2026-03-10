// routes/upload.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { UPLOADS_PATH } from '../config.js';
import { getSession as smGetSession } from '../services/session/sessionManager.js';

export const UPLOAD_DIR = UPLOADS_PATH;

const ALLOWED_MIME_TYPES: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
};

// Ensure upload directory exists
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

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

    // Only restrict MIME type in folder mode (non-sandbox)
    if (!isSandbox && !isImage) {
      return reply.code(400).send({
        error: `Invalid file type. Allowed: ${Object.keys(ALLOWED_MIME_TYPES).join(', ')}`
      });
    }

    const id = randomUUID();
    const ext = ALLOWED_MIME_TYPES[data.mimetype] || path.extname(data.filename) || '';
    const uniqueName = `${id}${ext}`;
    const buffer = await data.toBuffer();

    let filePath: string;
    let sandboxFilePath: string | null = null;

    if (isSandbox && sessionState?.sandboxPath) {
      // Sandbox mode: write directly to sandbox directory only
      fs.mkdirSync(sessionState.sandboxPath, { recursive: true });
      sandboxFilePath = path.join(sessionState.sandboxPath, data.filename);
      fs.writeFileSync(sandboxFilePath, buffer);
      filePath = sandboxFilePath;
      console.log(`[UPLOAD] Saved to sandbox: ${sandboxFilePath}`);
    } else {
      // Folder mode: write to uploads directory
      filePath = path.join(UPLOAD_DIR, uniqueName);
      fs.writeFileSync(filePath, buffer);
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

    // Store metadata for later retrieval
    uploadedImages.set(id, uploadedImage);

    console.log(`[UPLOAD] Saved: ${uniqueName} (${data.mimetype}, ${buffer.length} bytes, image: ${isImage})`);

    return {
      success: true,
      ...uploadedImage,
    };
  } catch (error) {
    console.error('[UPLOAD] Error:', error);
    return reply.code(500).send({ error: 'Upload failed' });
  }
};

/**
 * Read an uploaded image and return as base64
 */
export const getImageAsBase64 = async (id: string): Promise<{ data: string; mimeType: string } | null> => {
  const image = uploadedImages.get(id);
  
  if (!image) {
    // Try to find by filename in upload directory
    const files = fs.readdirSync(UPLOAD_DIR);
    const found = files.find(f => f.startsWith(id));
    
    if (!found) {
      console.warn(`[UPLOAD] Image not found: ${id}`);
      return null;
    }
    
    const filePath = path.join(UPLOAD_DIR, found);
    const ext = path.extname(found).toLowerCase();
    const mimeTypes: Record<string, string> = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.webp': 'image/webp',
    };
    
    const buffer = fs.readFileSync(filePath);
    return {
      data: buffer.toString('base64'),
      mimeType: mimeTypes[ext] || 'image/png',
    };
  }

  if (!fs.existsSync(image.path)) {
    console.warn(`[UPLOAD] Image file missing: ${image.path}`);
    return null;
  }

  const buffer = fs.readFileSync(image.path);
  return {
    data: buffer.toString('base64'),
    mimeType: image.mimeType,
  };
};