// routes/upload.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { randomUUID } from 'crypto';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const UPLOAD_DIR = path.join(__dirname, '..', 'data', 'uploads');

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

    if (!ALLOWED_MIME_TYPES[data.mimetype]) {
      return reply.code(400).send({ 
        error: `Invalid file type. Allowed: ${Object.keys(ALLOWED_MIME_TYPES).join(', ')}` 
      });
    }

    const id = randomUUID();
    const ext = ALLOWED_MIME_TYPES[data.mimetype];
    const uniqueName = `${id}${ext}`;
    const filePath = path.join(UPLOAD_DIR, uniqueName);

    const buffer = await data.toBuffer();
    fs.writeFileSync(filePath, buffer);

    const uploadedImage: UploadedImage = {
      id,
      filename: uniqueName,
      originalName: data.filename,
      mimeType: data.mimetype,
      path: filePath,
      size: buffer.length,
    };

    // Store metadata for later retrieval
    uploadedImages.set(id, uploadedImage);

    console.log(`[UPLOAD] Saved: ${uniqueName} (${data.mimetype}, ${buffer.length} bytes)`);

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