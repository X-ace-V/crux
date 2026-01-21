// routes/browse.js
import { openFolderDialog } from '../services/dialog.js';

export const browseRoute = async (req, reply) => {
  const path = await openFolderDialog();

  if (!path) {
    return reply.code(400).send({ error: 'No folder selected' });
  }

  return { path };
};