// channels/responseHelpers.ts
// File detection and sending after AI responses

import fs from 'fs';
import path from 'path';
import type { SessionState } from '../state.js';
import type { ChannelSessionBinding, ChannelAdapter } from '../types/channel.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('CHANNEL');

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB

// Email can't carry a whole codebase — a task that generates many files would
// otherwise blow up the message. Cap attachments for email only; the agent's
// answer text already describes what it did. Other channels are unaffected.
const EMAIL_MAX_FILES = 5;
const EMAIL_MAX_TOTAL_BYTES = 20 * 1024 * 1024;
const SENDABLE_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg',
  '.pdf', '.txt', '.csv', '.json', '.xml',
  '.js', '.ts', '.tsx', '.jsx', '.py', '.html', '.css', '.md',
  '.zip', '.tar', '.gz', '.tgz',
  '.doc', '.docx', '.xls', '.xlsx', '.pptx',
]);

export const extToMime = (ext: string): string => {
  const map: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.pdf': 'application/pdf',
    '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xls': 'application/vnd.ms-excel',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.ppt': 'application/vnd.ms-powerpoint',
    '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    '.zip': 'application/zip',
    '.tar': 'application/x-tar',
    '.gz': 'application/gzip',
    '.tgz': 'application/gzip',
    '.txt': 'text/plain',
    '.csv': 'text/csv',
    '.json': 'application/json',
    '.xml': 'application/xml',
    '.js': 'text/javascript',
    '.ts': 'text/typescript',
    '.tsx': 'text/typescript',
    '.jsx': 'text/javascript',
    '.py': 'text/x-python',
    '.html': 'text/html',
    '.css': 'text/css',
    '.md': 'text/markdown',
  };
  return map[ext] || 'application/octet-stream';
};

export const extractAndSendPaths = async (
  text: string,
  trySendFile: (p: string) => Promise<boolean>,
): Promise<void> => {
  const backtickPathRegex = /`(\/(?:Users|home|tmp|var|opt|Library)[^`]+\.[a-zA-Z0-9]+)`/g;
  let match: RegExpExecArray | null;
  while ((match = backtickPathRegex.exec(text)) !== null) {
    await trySendFile(match[1]);
  }

  const simplePathRegex = /(\/(?:Users|home|tmp|var|opt|Library)\/[^\s,`'"*?<>|]+\.[a-zA-Z0-9]+)/g;
  while ((match = simplePathRegex.exec(text)) !== null) {
    await trySendFile(match[1]);
  }
};

export const sendCreatedFiles = async (
  sessionState: SessionState,
  allParts: any[],
  combinedText: string,
  binding: ChannelSessionBinding,
  adapter: ChannelAdapter,
): Promise<void> => {
  const basePath = sessionState.sandboxPath || sessionState.folderPath;
  const sentFiles = new Set<string>();

  // Email-only attachment cap (see consts above).
  const isEmail = binding.channelType === 'email';
  let sentBytes = 0;
  const emailCapReached = (size: number): boolean =>
    isEmail && (sentFiles.size >= EMAIL_MAX_FILES || sentBytes + size > EMAIL_MAX_TOTAL_BYTES);

  const trySendFile = async (filePath: string): Promise<boolean> => {
    try {
      const absPath = path.isAbsolute(filePath)
        ? filePath
        : basePath ? path.join(basePath, filePath) : null;

      if (!absPath || !basePath) return false;
      if (sentFiles.has(absPath)) return false;

      const normalizedBase = path.resolve(basePath);
      if (!path.resolve(absPath).startsWith(normalizedBase + path.sep) && path.resolve(absPath) !== normalizedBase) {
        log.warn(`Blocked file outside session boundary: ${path.basename(absPath)}`);
        return false;
      }

      if (!fs.existsSync(absPath)) return false;

      const stats = fs.statSync(absPath);
      if (!stats.isFile()) return false;
      if (stats.size > MAX_FILE_SIZE || stats.size === 0) return false;

      const ext = path.extname(absPath).toLowerCase();
      if (!SENDABLE_EXTENSIONS.has(ext)) return false;

      if (emailCapReached(stats.size)) {
        log.info(`email attachment cap reached - not attaching ${path.basename(absPath)}`);
        return false;
      }

      const buffer = fs.readFileSync(absPath);
      const filename = path.basename(absPath);
      const mimetype = extToMime(ext);

      await adapter.sendFile(binding.channelUserId, buffer, mimetype, filename, filename);
      sentFiles.add(absPath);
      sentBytes += stats.size;
      log.debug(`Sent file: ${filename} (${stats.size} bytes)`);
      return true;
    } catch (err) {
      log.error(`Failed to send file ${filePath}:`, err);
      return false;
    }
  };

  // 0. Generated images — the plugin writes straight into the session sandbox,
  // so basePath/{imageId}.{ext} is the canonical hit. Fall back to the raw
  // filePath the tool emitted in case basePath isn't the sandbox (e.g. some
  // older binding paths) or the plugin used the tmpdir fallback.
  const toolParts = allParts.filter((p: any) => p.type === 'tool');
  for (const tool of toolParts) {
    if (tool.tool === 'generate_image') {
      try {
        const rawOutput = tool.output;
        const parsed = typeof rawOutput === 'string' ? JSON.parse(rawOutput) : rawOutput;
        const imageId = tool.parsedData?.imageId || '';
        const mimeType = parsed?.mimeType || tool.parsedData?.mimeType || 'image/jpeg';
        const ext = mimeType === 'image/png' ? '.png' : '.jpg';

        if (basePath && imageId) {
          const sandboxPath = path.join(basePath, `${imageId}${ext}`);
          if (fs.existsSync(sandboxPath)) {
            const imgBuffer = fs.readFileSync(sandboxPath);
            if (emailCapReached(imgBuffer.length)) { log.info('email attachment cap reached - not attaching generated image'); continue; }
            const imgName = `generated-image${ext}`;
            await adapter.sendFile(binding.channelUserId, imgBuffer, mimeType, imgName, imgName);
            sentFiles.add(sandboxPath);
            sentBytes += imgBuffer.length;
            log.info(`Sent generated image to channel: ${imgName} (${imgBuffer.length} bytes)`);
            continue;
          }
        }

        const filePath = parsed?.filePath || parsed?.tempPath || tool.parsedData?.filePath || '';
        if (filePath && fs.existsSync(filePath)) {
          const imgBuffer = fs.readFileSync(filePath);
          if (emailCapReached(imgBuffer.length)) { log.info('email attachment cap reached - not attaching generated image'); continue; }
          const imgName = `generated-image${ext}`;
          await adapter.sendFile(binding.channelUserId, imgBuffer, mimeType, imgName, imgName);
          sentFiles.add(filePath);
          sentBytes += imgBuffer.length;
          log.info(`Sent generated image to channel (from plugin path): ${imgName} (${imgBuffer.length} bytes)`);
        }
      } catch (err) {
        log.error(`generate_image send failed:`, (err as Error).message);
      }
    }
  }

  // 1. file_diff parts with operation 'created'
  const createdDiffs = allParts.filter(
    (p: any) => p.type === 'file_diff' && p.operation === 'created' && p.path,
  );
  for (const diff of createdDiffs) {
    await trySendFile(diff.path);
  }

  // 2. Extract file paths from tool inputs
  for (const tool of toolParts) {
    const input = tool.input || {};
    const filePath = input.file_path || input.path || input.filePath || '';
    if (filePath) await trySendFile(filePath);

    if (tool.tool === 'bash' && input.command) {
      extractAndSendPaths(input.command, trySendFile);
    }
  }

  // 3. Extract absolute file paths from AI text
  if (combinedText) {
    await extractAndSendPaths(combinedText, trySendFile);
  }

  // 4. Fallback: scan for mentioned filenames in session directory
  if (sentFiles.size === 0 && basePath) {
    try {
      const filenameRegex = /[\w./-]+\.([a-zA-Z0-9]{2,5})\b/g;
      const mentionedFilenames = new Set<string>();
      let fnMatch: RegExpExecArray | null;
      const searchText = combinedText + ' ' + allParts
        .filter((p: any) => p.type === 'tool')
        .map((p: any) => {
          const fp = p.input?.file_path || p.input?.path || p.input?.filePath || '';
          const cmd = p.input?.command || '';
          return `${fp} ${cmd}`;
        })
        .join(' ');

      while ((fnMatch = filenameRegex.exec(searchText)) !== null) {
        const fname = path.basename(fnMatch[0]);
        const ext = path.extname(fname).toLowerCase();
        if (SENDABLE_EXTENSIONS.has(ext)) {
          mentionedFilenames.add(fname);
        }
      }

      for (const fname of mentionedFilenames) {
        const fullPath = path.join(basePath, fname);
        await trySendFile(fullPath);
      }
    } catch (err) {
      log.error('Fallback file scan error:', err);
    }
  }
};
