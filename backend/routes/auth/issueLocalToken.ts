// routes/auth/issueLocalToken.ts
// POST /api/local-token/issue — hosted-only route. Given a valid better-auth
// session cookie (user has logged in via /api/auth/sign-in/*), issues a
// signed JWT the local Electron-bundled backend can verify offline.
//
// Flow:
//   Electron opens hosted login in a BrowserWindow
//     → user signs in through better-auth (sets session cookie)
//     → Electron calls this endpoint with the cookie
//     → hosted returns { token } (valid 90 days)
//     → Electron stores in safeStorage, passes to local backend via IPC
//
// The auth hook in server-hosted.ts already runs requireAuth on /api/* paths,
// so by the time this handler runs, req.authUser is populated with
// { id, slug } from the better-auth session. No additional auth check needed.

import type { FastifyRequest, FastifyReply } from 'fastify';
import { signLocalToken } from '../../auth/jwtKeys.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('LOCAL-TOKEN');

export const issueLocalTokenRoute = async (
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<void> => {
  const authUser = (req as any).authUser;
  if (!authUser?.id || !authUser?.slug) {
    reply.code(401).send({ error: 'Authentication required' });
    return;
  }

  try {
    const token = signLocalToken({ userId: authUser.id, slug: authUser.slug });
    log.info(`Issued local token for user ${authUser.slug}`);
    reply.send({ token });
  } catch (err) {
    log.error('Failed to sign local token:', (err as Error)?.message || err);
    reply.code(500).send({ error: 'Could not issue local token' });
  }
};
