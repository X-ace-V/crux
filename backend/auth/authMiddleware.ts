// auth/authMiddleware.ts
import type { FastifyRequest, FastifyReply } from "fastify";
import { fromNodeHeaders } from "better-auth/node";
import { auth } from "./auth.js";
import { resolveUserSlug } from "../lib/userSlug.js";
import { createLogger } from '../utils/logger.js';

const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const log = createLogger('AUTH');

// Per-request PERF logs are noisy in normal dev (polled endpoints fire every
// few seconds). Opt-in via AUTH_PERF_LOGS=1 when profiling auth latency.
const PERF_LOGS = process.env.AUTH_PERF_LOGS === '1';

export const requireAuth = async (req: FastifyRequest, reply: FastifyReply) => {
  const perfStart = performance.now();

  const session = await auth.api.getSession({
    headers: fromNodeHeaders(req.headers),
  });
  const afterSession = performance.now();

  if (!session) {
    reply.code(HTTP_UNAUTHORIZED).send({ error: "Authentication required" });
    return;
  }

  if (!session.user.emailVerified) {
    reply.code(HTTP_FORBIDDEN).send({ error: "Email verification required", code: "EMAIL_NOT_VERIFIED" });
    return;
  }

  (req as any).authUser = session.user;
  (req as any).authSession = session.session;

  // resolveUserSlug is memoized in-process — first call per user hits Neon, rest are O(1)
  try {
    const userSlug = await resolveUserSlug(session.user.id);
    const afterSlug = performance.now();
    (req as any).authUser.slug = userSlug;
    if (PERF_LOGS) {
      log.info(
        `[PERF] ${req.method} ${req.url} requireAuth: ` +
        `getSession=${(afterSession - perfStart).toFixed(1)}ms  ` +
        `resolveSlug=${(afterSlug - afterSession).toFixed(1)}ms  ` +
        `total=${(afterSlug - perfStart).toFixed(1)}ms`
      );
    }
  } catch (err) {
    log.error('Failed to resolve user slug:', err);
    reply.code(HTTP_UNAUTHORIZED).send({ error: "Could not resolve user account" });
    return;
  }
};
