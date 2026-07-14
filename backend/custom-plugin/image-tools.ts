// custom-plugin/image-tools.ts
// Auto-injects local/remote images into the prompt so the agent can see them
// directly through whatever model the user has selected. No separate API calls.

import fs from 'fs/promises';
import axios from 'axios';
import path from 'path';
import { createLogger } from '../utils/logger.js';

const log = createLogger('IMAGE');

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg']);

const MIME_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
};

/**
 * Matches:
 *  - Quoted paths: "./image.png", '/path/to/img.jpg'
 *  - Bare paths:   ./image.png, ../assets/logo.webp, C:\Users\pic.png
 *  - Web URLs:     https://example.com/photo.jpg
 */
function extractImageReferences(text: string): string[] {
  const refs: string[] = [];
  const extPattern = `\\.(?:${[...IMAGE_EXTENSIONS].map(ext => ext.slice(1)).join('|')})`;

  // Quoted paths/URLs (single or double quotes, backticks)
  const quotedRe = new RegExp(`["\`']([^"'\`\\s]*?${extPattern})(?:\\?[^"'\`]*)?["\`']`, 'gi');
  let match: RegExpExecArray | null;
  while ((match = quotedRe.exec(text)) !== null) {
    refs.push(match[1]);
  }

  // Web URLs (unquoted)
  const urlRe = new RegExp(`https?://[^\\s"'\`]+?${extPattern}(?:\\?[^\\s"'\`]*)?`, 'gi');
  while ((match = urlRe.exec(text)) !== null) {
    if (!refs.includes(match[0])) refs.push(match[0]);
  }

  // Bare local paths (unquoted) — ./foo.png, ../bar.jpg, /abs/path.gif, C:\path\img.png
  const pathRe = new RegExp(`(?:(?:\\.\\.?[\\\\/]|[\\\\/]|[a-zA-Z]:[\\\\/])[^\\s"'\`]*?${extPattern})`, 'gi');
  while ((match = pathRe.exec(text)) !== null) {
    if (!refs.includes(match[0])) refs.push(match[0]);
  }

  return refs;
}

async function readLocalImage(filePath: string, directory: string): Promise<{ url: string; mime: string; name: string } | null> {
  try {
    // Absolute paths inside the session directory are allowed — tools like pdftoppm
    // emit absolute paths. The traversal check below is the actual security gate.
    const resolved = path.isAbsolute(filePath)
      ? path.resolve(filePath)
      : path.resolve(directory, filePath);
    const normalizedCwd = path.resolve(directory);

    if (!resolved.startsWith(normalizedCwd + path.sep) && resolved !== normalizedCwd) {
      log.warn(`Path outside session rejected: ${filePath}`);
      return null;
    }

    await fs.access(resolved);

    const ext = path.extname(resolved).toLowerCase();
    const mime = MIME_TYPES[ext] || 'image/png';
    const buffer = await fs.readFile(resolved);
    const base64 = buffer.toString('base64');

    log.debug(`Loaded local image: ${path.basename(resolved)} (${mime}, ${Math.round(buffer.length / 1024)}KB)`);
    return {
      url: `data:${mime};base64,${base64}`,
      mime,
      name: path.basename(resolved),
    };
  } catch {
    log.warn(`Could not read: ${filePath}`);
    return null;
  }
}

async function fetchRemoteImage(url: string): Promise<{ url: string; mime: string; name: string } | null> {
  try {
    const res = await axios.get(url, { responseType: 'arraybuffer' });

    // axios types response headers as a union (string | number | true |
    // string[] | AxiosHeaders), so coerce to string before using string methods.
    const contentType = String(res.headers['content-type'] || '');
    if (!contentType.includes('image/')) return null;

    const mime = contentType.split(';')[0];
    const buffer = res.data as ArrayBuffer;
    const base64 = Buffer.from(buffer).toString('base64');
    const name = url.split('/').pop()?.split('?')[0] || 'image';

    log.debug(`Fetched remote image: ${url} (${mime}, ${Math.round(buffer.byteLength / 1024)}KB)`);
    return {
      url: `data:${mime};base64,${base64}`,
      mime,
      name,
    };
  } catch {
    log.warn(`Could not fetch: ${url}`);
    return null;
  }
}

/**
 * chat.message hook — scans user messages for image references,
 * reads them, and injects as file parts so the agent can see them
 * directly through the selected model's vision capability.
 */
export const imageMessageHook = async (
  input: { sessionID: string },
  output: { message: any; parts: any[] }
) => {
  // The backend injects uploaded images as base64 file parts AND includes the file path in text.
  // Without this check, the plugin would re-read that path and inject the same image a second time,
  // causing oversized prompts and model errors.
  const hasExistingImages = output.parts.some(
    (part: any) => part.type === 'file' && (part.mime?.startsWith('image/') || part.url?.startsWith('data:image/'))
  );
  if (hasExistingImages) {
    log.debug('Skipping auto-injection - images already present in prompt');
    return;
  }

  const textParts = output.parts.filter((part: any) => part.type === 'text' && part.text);
  if (textParts.length === 0) return;

  const fullText = textParts.map((part: any) => part.text).join(' ');
  const refs = extractImageReferences(fullText);
  if (refs.length === 0) return;

  log.debug(`Found ${refs.length} image reference(s) in message:`, refs);

  const directory = process.cwd();

  const injected: any[] = [];

  for (const ref of refs) {
    let imageData: { url: string; mime: string; name: string } | null = null;

    if (ref.startsWith('http://') || ref.startsWith('https://')) {
      imageData = await fetchRemoteImage(ref);
    } else {
      imageData = await readLocalImage(ref, directory);
    }

    if (imageData) {
      injected.push({
        type: 'file',
        url: imageData.url,
        mime: imageData.mime,
        name: imageData.name,
      });
    }
  }

  if (injected.length > 0) {
    // Insert image parts BEFORE the text parts so the agent sees images first
    const textIndex = output.parts.findIndex((part: any) => part.type === 'text');
    if (textIndex >= 0) {
      output.parts.splice(textIndex, 0, ...injected);
    } else {
      output.parts.push(...injected);
    }
    log.info(`Injected ${injected.length} image(s) into prompt`);
  }
};
