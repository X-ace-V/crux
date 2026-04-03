// auth/authMiddleware.ts
import type { FastifyRequest, FastifyReply } from "fastify";
import { fromNodeHeaders } from "better-auth/node";
import { auth } from "./auth.js";
import { resolveUserSlug } from "../lib/userSlug.js";
import { createLogger } from '../utils/logger.js';

const HTTP_UNAUTHORIZED = 401;
const log = createLogger('AUTH');

export const requireAuth = async (req: FastifyRequest, reply: FastifyReply) => {
  const session = await auth.api.getSession({
    headers: fromNodeHeaders(req.headers),
  });

  if (!session) {
    reply.code(HTTP_UNAUTHORIZED).send({ error: "Authentication required" });
    return;
  }

  (req as any).authUser = session.user;
  (req as any).authSession = session.session;

  // resolveUserSlug hits Neon only on first call per user — subsequent lookups are cached
  try {
    const userSlug = await resolveUserSlug(session.user.id);
    (req as any).authUser.slug = userSlug;
  } catch (err) {
    log.error('Failed to resolve user slug:', err);
    reply.code(HTTP_UNAUTHORIZED).send({ error: "Could not resolve user account" });
    return;
  }
};
