// routes/mcp/remotionCompile.ts
// Remotion source code compilation route.

import type { FastifyRequest, FastifyReply } from 'fastify';
import { log } from './shared.js';
import { errMsg } from '../../utils/logger.js';

// POST /api/mcp/remotion-compile — compiles source to playable HTML (used as iframe srcDoc)
export const remotionCompileRoute = async (
  req: FastifyRequest<{ Body: { sourceCode?: string; files?: Record<string, string>; entryPoint?: string; durationInFrames?: number; fps?: number; width?: number; height?: number } }>,
  reply: FastifyReply,
) => {
  const { sourceCode, files, entryPoint, durationInFrames, fps, width, height } = req.body || {};
  const hasFiles = files && typeof files === 'object' && Object.keys(files).length > 0;

  if (!sourceCode && !hasFiles) {
    return reply.code(400).send({ error: 'sourceCode or files is required' });
  }

  try {
    const { buildPlayerHTML } = await import('../../services/mcp/remotionProxy.js');
    const renderMeta = { durationInFrames, fps, width, height };
    const html = await buildPlayerHTML(hasFiles ? files! : sourceCode!, entryPoint, renderMeta);

    reply.header('Content-Type', 'text/html; charset=utf-8');
    reply.header('Cache-Control', 'no-cache');
    return reply.send(html);
  } catch (err: unknown) {
    const msg = errMsg(err);
    log.error(`Remotion compile error: ${msg}`);
    return reply.code(422).send({ error: `Compilation failed: ${msg}` });
  }
};
