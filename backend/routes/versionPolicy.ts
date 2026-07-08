// routes/versionPolicy.ts
// Public boot-time version gate: surfaces this deploy's min/latest from env; the client compares semver.

import type { FastifyRequest, FastifyReply } from 'fastify';

const readVersion = (raw: string | undefined): string | null => {
  const trimmed = (raw || '').trim();
  return trimmed || null;
};

export const versionPolicyRoute = (_req: FastifyRequest, reply: FastifyReply): void => {
  reply
    .header('Cache-Control', 'public, max-age=300')
    .send({
      minimumVersion: readVersion(process.env.CRUX_MIN_APP_VERSION),
      latestVersion: readVersion(process.env.CRUX_LATEST_APP_VERSION),
    });
};
