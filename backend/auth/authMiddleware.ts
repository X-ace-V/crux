import type { FastifyRequest, FastifyReply } from "fastify";
import { fromNodeHeaders } from "better-auth/node";
import { auth } from "./auth.js";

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
};
