// routes/index.ts
import type { FastifyInstance } from 'fastify';
import { healthRoute } from './health.js';
import { eventsRoute } from './events.js';
import { initRoute } from './sessions/init.js';
import { chatRoute, cancelRoute } from './sessions/chat.js';
import {
  listSessionsRoute,
  createSessionRoute,
  getSessionRoute,
  updateSessionRoute,
  deleteSessionRoute,
  getMessagesRoute,
  endSessionRoute,
  cleanupUserSessionsRoute,
} from './sessions/sessions.js';
import { uploadImageRoute, getImageRoute } from './upload.js';
import { resumeSessionRoute } from './sessions/resume.js';
import { startSessionRoute } from './sessions/startSession.js';
import {
  getConnectorsRoute,
  disconnectRoute,
  getStatusRoute,
} from './oauth.js';
import {
  getAvailableMCPsRoute,
  getAllMCPsRoute,
  getMCPStatusRoute,
  connectMCPRoute,
  disconnectMCPRoute,
  mcpOAuthStartRoute,
  mcpOAuthCallbackRoute,
  opencodeOAuthCallbackRoute,
  addCustomMCPRoute,
  getCustomMCPsRoute,
  updateCustomMCPRoute,
  deleteCustomMCPRoute,
  mcpImageProxyRoute,
  remotionCompileRoute,
  chromeBridgeHealthRoute,
  registerChromeMcpProxy,
} from './mcp/mcp.js';
import {
  getAllSkillsRoute,
  getSkillContentRoute,
  getSkillProjectsRoute,
  getCustomSkillsRoute,
  addCustomSkillRoute,
  getCustomSkillRoute,
  updateCustomSkillRoute,
  updateSkillContentRoute,
  deleteCustomSkillRoute,
} from './skills/skills.js';
import {
  getUsageSummaryRoute,
  getModelUsageRoute,
  getTotalUsageRoute,
  clearUsageRoute,
} from './usage/usage.js';
import {
  getProvidersRoute,
  saveProviderKeyRoute,
  deleteProviderKeyRoute,
} from './models.js';
import { transcribeRoute } from './audio.js';
import { registerAuthRoutes } from './auth/auth.js';
import { listFilesRoute, readFileRoute } from './files.js';
import { registerChannelRoutes } from './channels.js';
import { listAgentsRoute, liveAgentsRoute } from './agents.js';
import { rl } from '../middleware/rateLimit.js';
import { registerBrowserExtensionRoutes } from './browser-extension/index.js';
import { flushSummariesRoute, backfillMemoryRoute } from './dev.js';
import { embedQueryRoute, recallFactsRoute } from './internal.js';
import {
  listTagsRoute,
  forgetSessionRoute,
  forgetByTagRoute,
  forgetAllRoute,
} from './memory.js';
import {
  getSettingsProfileRoute,
  putSettingsProfileRoute,
} from './settingsProfile.js';

// Runtime classification. Reads raw CRUX_RUNTIME env var (not via getCruxRuntime helper)
// so we can distinguish "unset" (register everything, today's behavior) from "explicit
// hosted" (skip local-only) and "explicit local" (skip hosted-only).
//
// Hosted-only routes need Postgres / better-auth cookies / OAuth client secrets /
// channel bot tokens / public webhook URLs.
//
// Local-only routes need SQLite / opencode spawn / per-user filesystem / localhost
// plugin subprocess access.
const classifyRuntime = (): { includeLocal: boolean; includeHosted: boolean } => {
  const raw = process.env.CRUX_RUNTIME;
  if (raw === 'local')  return { includeLocal: true,  includeHosted: false };
  if (raw === 'hosted') return { includeLocal: false, includeHosted: true  };
  // Unset → register both (preserves existing monolith deployments)
  return { includeLocal: true, includeHosted: true };
};

const registerHostedRoutes = (fastify: FastifyInstance): void => {
  // Auth routes (must be registered before other routes so /api/auth/* is matched)
  registerAuthRoutes(fastify);

  // ── MCP OAuth callbacks — public URLs registered with GitHub/Google, use client secrets ──
  fastify.get('/api/mcp/oauth/callback', { config: { rateLimit: rl('unauthenticated') } }, mcpOAuthCallbackRoute);
  fastify.get('/api/mcp/opencode-oauth/callback', { config: { rateLimit: rl('unauthenticated') } }, opencodeOAuthCallbackRoute);
  fastify.get('/api/mcp/:id/oauth/start', { config: { rateLimit: rl('write') } }, mcpOAuthStartRoute);

  // ── Channels (TG/Discord/WA bot tokens, 24/7 presence, public webhooks) ──
  registerChannelRoutes(fastify);
};

const registerLocalRoutes = (fastify: FastifyInstance): void => {
  // SSE — rate limiting handled inside the handler (connection-based, not request-based)
  fastify.get('/api/events', { config: { rateLimit: false } }, eventsRoute);

  // ── Heavy Tier ──
  fastify.post('/api/start-session', { config: { rateLimit: rl('heavy') } }, startSessionRoute);
  fastify.post('/api/init', { config: { rateLimit: rl('heavy') } }, initRoute);

  // ── Chat ──
  fastify.post('/api/chat', { config: { rateLimit: rl('chat') } }, chatRoute);
  fastify.post('/api/chat/cancel', { config: { rateLimit: rl('chat') } }, cancelRoute);

  // ── Sessions ──
  fastify.get('/api/sessions', { config: { rateLimit: rl('read') } }, listSessionsRoute);
  fastify.post('/api/sessions', { config: { rateLimit: rl('write') } }, createSessionRoute);
  // Cleanup must be registered before :id wildcard to avoid "cleanup" matching as an ID
  fastify.post('/api/sessions/cleanup', { config: { rateLimit: rl('write') } }, cleanupUserSessionsRoute);
  fastify.get('/api/sessions/:id', { config: { rateLimit: rl('read') } }, getSessionRoute);
  fastify.patch('/api/sessions/:id', { config: { rateLimit: rl('write') } }, updateSessionRoute);
  fastify.delete('/api/sessions/:id', { config: { rateLimit: rl('write') } }, deleteSessionRoute);
  fastify.get('/api/sessions/:id/messages', { config: { rateLimit: rl('read') } }, getMessagesRoute);
  fastify.post('/api/sessions/:id/end', { config: { rateLimit: rl('write') } }, endSessionRoute);
  fastify.post('/api/sessions/:id/resume', { config: { rateLimit: rl('heavy') } }, resumeSessionRoute);

  // ── Uploads ──
  fastify.post('/api/upload/image', { config: { rateLimit: rl('upload') } }, uploadImageRoute);
  fastify.get('/api/upload/image/:id', { config: { rateLimit: rl('read') } }, getImageRoute);

  // ── Agents ──
  fastify.get('/api/agents', { config: { rateLimit: rl('read') } }, listAgentsRoute);
  fastify.get('/api/agents/live', { config: { rateLimit: rl('read') } }, liveAgentsRoute);

  // ── Connector Status (legacy) ──
  fastify.get('/api/connectors', { config: { rateLimit: rl('read') } }, getConnectorsRoute);
  fastify.post('/api/connectors/:service/disconnect', { config: { rateLimit: rl('write') } }, disconnectRoute);
  fastify.get('/api/connectors/:service/status', { config: { rateLimit: rl('read') } }, getStatusRoute);

  // ── MCP ──
  fastify.get('/api/mcp/available', { config: { rateLimit: rl('read') } }, getAvailableMCPsRoute);
  fastify.get('/api/mcp/all', { config: { rateLimit: rl('read') } }, getAllMCPsRoute);
  fastify.get('/api/mcp/status', { config: { rateLimit: rl('read') } }, getMCPStatusRoute);

  // Must be before :id wildcard routes
  fastify.get('/api/mcp/image-proxy', { config: { rateLimit: rl('proxy') } }, mcpImageProxyRoute);

  // Must be before :id wildcard routes
  fastify.post('/api/mcp/remotion-compile', { config: { rateLimit: rl('heavy') } }, remotionCompileRoute);

  // Chrome bridge health + MCP proxy (used by browser extension agent only, not desktop connector)
  fastify.get('/api/mcp/chrome-browser/health', { config: { rateLimit: rl('read') } }, chromeBridgeHealthRoute);
  registerChromeMcpProxy(fastify);

  // Must be before :id wildcard routes
  fastify.get('/api/mcp/custom', { config: { rateLimit: rl('read') } }, getCustomMCPsRoute);
  fastify.post('/api/mcp/custom', { config: { rateLimit: rl('write') } }, addCustomMCPRoute);
  fastify.put('/api/mcp/custom/:id', { config: { rateLimit: rl('write') } }, updateCustomMCPRoute);
  fastify.delete('/api/mcp/custom/:id', { config: { rateLimit: rl('write') } }, deleteCustomMCPRoute);

  // Connect/disconnect (plus menu — actually loads/unloads tools, one at a time)
  fastify.post('/api/mcp/:id/connect', { config: { rateLimit: rl('write') } }, connectMCPRoute);
  fastify.post('/api/mcp/:id/disconnect', { config: { rateLimit: rl('write') } }, disconnectMCPRoute);

  // ── Skills ──
  fastify.get('/api/skills/all', { config: { rateLimit: rl('read') } }, getAllSkillsRoute);
  fastify.get('/api/skills/projects', { config: { rateLimit: rl('read') } }, getSkillProjectsRoute);
  fastify.get('/api/skills/custom', { config: { rateLimit: rl('read') } }, getCustomSkillsRoute);
  fastify.post('/api/skills/custom', { config: { rateLimit: rl('upload') } }, addCustomSkillRoute);
  fastify.get('/api/skills/custom/:id', { config: { rateLimit: rl('read') } }, getCustomSkillRoute);
  fastify.put('/api/skills/custom/:id', { config: { rateLimit: rl('write') } }, updateCustomSkillRoute);
  fastify.put('/api/skills/custom/:id/content', { config: { rateLimit: rl('write') } }, updateSkillContentRoute);
  fastify.delete('/api/skills/custom/:id', { config: { rateLimit: rl('write') } }, deleteCustomSkillRoute);
  fastify.get('/api/skills/:name/content', { config: { rateLimit: rl('read') } }, getSkillContentRoute);

  // ── Usage ──
  fastify.get('/api/usage', { config: { rateLimit: rl('read') } }, getUsageSummaryRoute);
  fastify.get('/api/usage/total', { config: { rateLimit: rl('read') } }, getTotalUsageRoute);
  fastify.get('/api/usage/models/:model', { config: { rateLimit: rl('read') } }, getModelUsageRoute);
  fastify.delete('/api/usage', { config: { rateLimit: rl('write') } }, clearUsageRoute);

  // ── Model Providers ──
  fastify.get('/api/models/providers', { config: { rateLimit: rl('read') } }, getProvidersRoute);
  fastify.post('/api/models/providers/:id/key', { config: { rateLimit: rl('write') } }, saveProviderKeyRoute);
  fastify.delete('/api/models/providers/:id/key', { config: { rateLimit: rl('write') } }, deleteProviderKeyRoute);

  // ── Audio ──
  fastify.post('/api/audio/transcribe', { config: { rateLimit: rl('upload') } }, transcribeRoute);

  // ── Project Files ──
  fastify.get('/api/sessions/:sessionId/files', { config: { rateLimit: rl('read') } }, listFilesRoute);
  fastify.get('/api/sessions/:sessionId/file', { config: { rateLimit: rl('read') } }, readFileRoute);

  // ── Browser Extension ──
  registerBrowserExtensionRoutes(fastify);

  // ── Memory management ──
  fastify.get('/api/memory/tags', { config: { rateLimit: rl('read') } }, listTagsRoute);
  fastify.delete('/api/memory/sessions/:id', { config: { rateLimit: rl('write') } }, forgetSessionRoute);
  fastify.delete('/api/memory/tags/:tag', { config: { rateLimit: rl('write') } }, forgetByTagRoute);
  fastify.delete('/api/memory', { config: { rateLimit: rl('write') } }, forgetAllRoute);

  // ── Settings profile (General settings page — names + user-declared signals) ──
  fastify.get('/api/settings/profile', { config: { rateLimit: rl('read') } }, getSettingsProfileRoute);
  fastify.put('/api/settings/profile', { config: { rateLimit: rl('write') } }, putSettingsProfileRoute);

  // ── Internal (consumed by the opencode plugin subprocess, not frontend) ──
  fastify.post('/api/internal/embed-query', { config: { rateLimit: rl('heavy') } }, embedQueryRoute);
  fastify.post('/api/internal/recall-facts', { config: { rateLimit: rl('heavy') } }, recallFactsRoute);

  // ── Dev escape hatches (no-op in production via NODE_ENV check inside handler) ──
  fastify.post('/api/dev/flush-summaries', { config: { rateLimit: rl('write') } }, flushSummariesRoute);
  fastify.post('/api/dev/backfill-memory', { config: { rateLimit: rl('heavy') } }, backfillMemoryRoute);
};

export const registerRoutes = (fastify: FastifyInstance): void => {
  // /api/health registered in both runtimes — Electron's backend-spawner probes it
  // to know when the local child is ready; hosted uptime checks hit the same path.
  fastify.get('/api/health', { config: { rateLimit: false } }, healthRoute);

  const { includeLocal, includeHosted } = classifyRuntime();
  if (includeHosted) registerHostedRoutes(fastify);
  if (includeLocal)  registerLocalRoutes(fastify);
};
