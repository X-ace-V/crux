import type { FastifyRequest, FastifyReply } from "fastify";
import { fromNodeHeaders } from "better-auth/node";
import { auth } from "./auth.js";
import { resolveUserSlug } from "../lib/userSlug.js";
import { createLogger } from '../utils/logger.js';

const log = createLogger('AUTH');

export const requireAuth = async (req: FastifyRequest, reply: FastifyReply) => {
  const session = await auth.api.getSession({
    headers: fromNodeHeaders(req.headers),
  });
  if (!session) {
    reply.code(401).send({ error: "Authentication required" });
    return;
  }
  (req as any).authUser = session.user;
  (req as any).authSession = session.session;

  // Resolve and attach username slug (cached in Neon after first call)
  try {
    const slug = await resolveUserSlug(session.user.id);
    (req as any).authUser.slug = slug;
  } catch (err) {
    log.error('Failed to resolve user slug:', err);
  }
};
