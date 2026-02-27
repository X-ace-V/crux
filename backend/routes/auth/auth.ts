import type { FastifyInstance } from "fastify";
import { auth } from "../../auth/auth.js";
import { requireAuth } from "../../auth/authMiddleware.js";

export const registerAuthRoutes = (fastify: FastifyInstance): void => {
  // Catch-all route that delegates to better-auth's built-in handler.
  // Converts Fastify request to Web Request since better-auth uses the Fetch API.
  // This auto-provides:
  //   POST /api/auth/sign-up/email
  //   POST /api/auth/sign-in/email
  //   GET  /api/auth/sign-in/social
  //   GET  /api/auth/callback/google
  //   GET  /api/auth/get-session
  //   POST /api/auth/sign-out
  //   ...and more
  fastify.route({
    method: ["GET", "POST"],
    url: "/api/auth/*",
    async handler(request, reply) {
      const url = new URL(
        request.url,
        `http://${request.headers.host}`
      );

      const headers = new Headers();
      Object.entries(request.headers).forEach(([key, value]) => {
        if (value) headers.append(key, String(value));
      });

      const req = new Request(url.toString(), {
        method: request.method,
        headers,
        ...(request.body ? { body: JSON.stringify(request.body) } : {}),
      });

      const response = await auth.handler(req);

      reply.status(response.status);
      response.headers.forEach((value, key) => {
        reply.header(key, value);
      });

      if (response.body) {
        const text = await response.text();
        reply.send(text);
      } else {
        reply.send();
      }
    },
  });

  // Browser-friendly page for social sign-in.
  // Serves a tiny HTML page that POSTs to better-auth from the browser,
  // ensuring cookies (state) are set properly on the browser context.
  fastify.get("/api/auth/login/google", async (request, reply) => {
    const callbackURL = process.env.CORS_ORIGIN || "http://localhost:5173";
    reply.type("text/html").send(`<!DOCTYPE html>
<html><body><p>Redirecting to Google...</p><script>
fetch('/api/auth/sign-in/social', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ provider: 'google', callbackURL: '${callbackURL}' }),
  credentials: 'include'
}).then(r => r.json()).then(d => {
  if (d.url) window.location.href = d.url;
  else document.body.textContent = 'Error: ' + JSON.stringify(d);
}).catch(e => document.body.textContent = 'Error: ' + e.message);
</script></body></html>`);
  });

  // Protected route: returns current user profile
  fastify.get(
    "/api/auth/me",
    { preHandler: requireAuth },
    async (req, reply) => {
      reply.send({
        user: (req as any).authUser,
        session: (req as any).authSession,
      });
    }
  );
};
