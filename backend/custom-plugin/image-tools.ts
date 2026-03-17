// opencode-plugin/image-tools.ts
// Auto-injects local/remote images into the prompt so the agent can see them
// directly through whatever model the user has selected. No separate API calls.

import fs from 'fs/promises';
import axios from 'axios';
import path from 'path';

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
 * Extract image file paths and URLs from user message text.
 * Matches:
 *  - Quoted paths: "./image.png", '/path/to/img.jpg'
 *  - Bare paths:   ./image.png, ../assets/logo.webp, C:\Users\pic.png
 *  - Web URLs:     https://example.com/photo.jpg
 */
function extractImageReferences(text: string): string[] {
  const refs: string[] = [];
  const extPattern = `\\.(?:${[...IMAGE_EXTENSIONS].map(e => e.slice(1)).join('|')})`;

  // Quoted paths/URLs (single or double quotes, backticks)
  const quotedRe = new RegExp(`["\`']([^"'\`\\s]*?${extPattern})(?:\\?[^"'\`]*)?["\`']`, 'gi');
  let m: RegExpExecArray | null;
  while ((m = quotedRe.exec(text)) !== null) {
    refs.push(m[1]);
  }

  // Web URLs (unquoted)
  const urlRe = new RegExp(`https?://[^\\s"'\`]+?${extPattern}(?:\\?[^\\s"'\`]*)?`, 'gi');
  while ((m = urlRe.exec(text)) !== null) {
    if (!refs.includes(m[0])) refs.push(m[0]);
  }

  // Bare local paths (unquoted) — ./foo.png, ../bar.jpg, /abs/path.gif, C:\path\img.png
  const pathRe = new RegExp(`(?:(?:\\.\\.?[\\\\/]|[\\\\/]|[a-zA-Z]:[\\\\/])[^\\s"'\`]*?${extPattern})`, 'gi');
  while ((m = pathRe.exec(text)) !== null) {
    if (!refs.includes(m[0])) refs.push(m[0]);
  }

  return refs;
}

/**
 * Read an image from a local file path and return as a data URL.
 */
async function readLocalImage(filePath: string, directory: string): Promise<{ url: string; mime: string; name: string } | null> {
  try {
    // Reject absolute paths — only allow relative paths within CWD
    if (path.isAbsolute(filePath)) {
      console.warn(`[IMAGE] Absolute path rejected: ${filePath}`);
      return null;
    }

    const resolved = path.resolve(directory, filePath);
    const normalizedCwd = path.resolve(directory);

    // Prevent path traversal outside the session directory
    if (!resolved.startsWith(normalizedCwd + path.sep) && resolved !== normalizedCwd) {
      console.warn(`[IMAGE] Path traversal rejected: ${filePath}`);
      return null;
    }

    await fs.access(resolved);

    const ext = path.extname(resolved).toLowerCase();
    const mime = MIME_TYPES[ext] || 'image/png';
    const buffer = await fs.readFile(resolved);
    const base64 = buffer.toString('base64');

    console.log(`[IMAGE] Loaded local image: ${path.basename(resolved)} (${mime}, ${Math.round(buffer.length / 1024)}KB)`);
    return {
      url: `data:${mime};base64,${base64}`,
      mime,
      name: path.basename(resolved),
    };
  } catch {
    console.warn(`[IMAGE] Could not read: ${filePath}`);
    return null;
  }
}

/**
 * Fetch an image from a URL and return as a data URL.
 */
async function fetchRemoteImage(url: string): Promise<{ url: string; mime: string; name: string } | null> {
  try {
    const res = await axios.get(url, { responseType: 'arraybuffer' });

    const contentType = res.headers['content-type'] || '';
    if (!contentType.includes('image/')) return null;

    const mime = contentType.split(';')[0];
    const buffer = res.data as ArrayBuffer;
    const base64 = Buffer.from(buffer).toString('base64');
    const name = url.split('/').pop()?.split('?')[0] || 'image';

    console.log(`[IMAGE] Fetched remote image: ${url} (${mime}, ${Math.round(buffer.byteLength / 1024)}KB)`);
    return {
      url: `data:${mime};base64,${base64}`,
      mime,
      name,
    };
  } catch {
    console.warn(`[IMAGE] Could not fetch: ${url}`);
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
  // Skip auto-injection if images were already provided as file parts (e.g., UI uploads).
  // The backend injects uploaded images as base64 file parts AND includes the file path in text.
  // Without this check, the plugin would re-read that path and inject the same image a second time,
  // causing oversized prompts and model errors.
  const hasExistingImages = output.parts.some(
    (p: any) => p.type === 'file' && (p.mime?.startsWith('image/') || p.url?.startsWith('data:image/'))
  );
  if (hasExistingImages) {
    console.log('[IMAGE] Skipping auto-injection — images already present in prompt');
    return;
  }

  // Find all text parts in the message
  const textParts = output.parts.filter((p: any) => p.type === 'text' && p.text);
  if (textParts.length === 0) return;

  const fullText = textParts.map((p: any) => p.text).join(' ');
  const refs = extractImageReferences(fullText);
  if (refs.length === 0) return;

  console.log(`[IMAGE] Found ${refs.length} image reference(s) in message:`, refs);

  // Resolve project directory from the first text part or cwd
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
    const textIndex = output.parts.findIndex((p: any) => p.type === 'text');
    if (textIndex >= 0) {
      output.parts.splice(textIndex, 0, ...injected);
    } else {
      output.parts.push(...injected);
    }
    console.log(`[IMAGE] Injected ${injected.length} image(s) into prompt`);
  }
};
