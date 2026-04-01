// routes/audio.ts — Speech-to-text transcription using local Whisper (no API keys needed)

import type { FastifyRequest, FastifyReply } from 'fastify';
import { transcribeLocal } from '../services/localWhisper.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('AUDIO');

// ── Validation ──
const MIN_AUDIO_BYTES = 100;

export const transcribeRoute = async (
  req: FastifyRequest,
  reply: FastifyReply
) => {
  try {
    const data = await req.file();
    if (!data) {
      log.error('No file in request');
      return reply.code(400).send({ error: 'No audio file uploaded' });
    }

    const buffer = await data.toBuffer();
    log.debug(`Audio: ${buffer.length} bytes, mime: ${data.mimetype}`);

    if (buffer.length < MIN_AUDIO_BYTES) {
      return reply.code(400).send({ error: 'Audio too short' });
    }

    const text = await transcribeLocal(buffer);

    log.info(`Transcribed: "${text}"`);
    return reply.send({ text });
  } catch (error) {
    log.error('Transcription failed:', error);
    return reply.code(500).send({ error: 'Transcription failed' });
  }
};
