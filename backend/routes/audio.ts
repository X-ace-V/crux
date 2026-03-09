// routes/audio.ts — Speech-to-text transcription using local Whisper (no API keys needed)

import type { FastifyRequest, FastifyReply } from 'fastify';
import { transcribeLocal } from '../services/localWhisper.js';

export const transcribeRoute = async (
  req: FastifyRequest,
  reply: FastifyReply
) => {
  try {
    const data = await req.file();
    if (!data) {
      console.error('[Transcribe] No file in request');
      return reply.code(400).send({ error: 'No audio file uploaded' });
    }

    const buffer = await data.toBuffer();
    console.log(`[Transcribe] Audio: ${buffer.length} bytes, mime: ${data.mimetype}`);

    if (buffer.length < 100) {
      return reply.code(400).send({ error: 'Audio too short' });
    }

    const text = await transcribeLocal(buffer);

    console.log(`[Transcribe] "${text}"`);
    return reply.send({ text });
  } catch (error) {
    console.error('[Transcribe] Error:', error);
    return reply.code(500).send({ error: 'Transcription failed' });
  }
};
