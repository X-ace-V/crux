// routes/browse.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { openFolderDialog } from '../services/dialog.js';

export const browseRoute = async (req: FastifyRequest, reply: FastifyReply) => {
  const path = await openFolderDialog();

  if (!path) {
    return reply.code(400).send({ error: 'No folder selected' });
  }

  return { path };
};