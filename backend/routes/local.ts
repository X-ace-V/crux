// routes/local.ts
// Routes registered by the Electron-bundled backend. Imports ONLY the route
// handlers whose logic is safe to ship to end-user PCs:
//
//   - chat + sessions + opencode spawn → needs local opencode + SQLite
//   - uploads / files / audio → needs local filesystem
//   - skills / MCP (non-OAuth) / models → per-user JSON stores
//   - memory / usage / settings → per-user SQLite
//   - agents / browser-extension → extension-facing local API
//   - internal → opencode plugin subprocess (localhost-only)
//   - dev escape hatches → local SQLite maintenance
//
// Does NOT import: auth/auth.ts (better-auth), channels/*, routes/admin/*,
// routes/oauth.ts (MCP OAuth callbacks with client secrets). Those belong
// to routes/hosted.ts and the hosted backend.

import type { FastifyInstance } from 'fastify';
import { eventsRoute } from './events.js';
import { initRoute } from './sessions/init.js';
import { chatRoute, cancelRoute, compactRoute } from './sessions/chat.js';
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
import { bashModeRoute, bashApprovalRoute } from './sessions/bashMode.js';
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
  addCustomMCPRoute,
  getCustomMCPsRoute,
  updateCustomMCPRoute,
  deleteCustomMCPRoute,
  mcpImageProxyRoute,
  remotionCompileRoute,
  chromeBridgeHealthRoute,
  registerChromeMcpProxy,
  registerRemoteMcpProxy,
  getGoogleByokStatusRoute,
  saveGoogleByokRoute,
  clearGoogleByokRoute,
  recheckGoogleCapabilitiesRoute,
  googleOauthStartRoute,
} from './mcp/mcp.js';
import { mcpOAuthCallbackRoute, opencodeOAuthCallbackRoute } from './mcp/oauthFlows.js';
import {
  getCustomPluginsRoute,
  addCustomPluginRoute,
  updateCustomPluginRoute,
  deleteCustomPluginRoute,
} from './plugins/customPlugins.js';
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
  getLiveAssistTotalUsageRoute,
  clearLiveAssistUsageRoute,
} from './usage/usage.js';
import {
  getProvidersRoute,
  getProviderCatalogRoute,
  saveProviderKeyRoute,
  deleteProviderKeyRoute,
} from './models.js';
import {
  getSubscriptionsRoute,
  connectSubscriptionRoute,
  completeSubscriptionRoute,
  disconnectSubscriptionRoute,
} from './subscriptions.js';
import {
  scanLocalModelsRoute,
  validateLocalEndpointRoute,
  listLocalEndpointsRoute,
  addLocalEndpointRoute,
  refreshLocalEndpointRoute,
  deleteLocalEndpointRoute,
} from './models-local.js';
import { registerLiveAssistRoute } from './liveAssist.js';
import {
  getLiveAssistPrefsRoute,
  putLiveAssistPrefsRoute,
  deleteLiveAssistPrefsRoute,
} from './liveAssistPrefs.js';
import {
  listLiveSessionsRoute,
  putLiveSessionPersonaRoute,
  getLiveSessionRoute,
  deleteLiveSessionRoute,
} from './liveAssistSessions.js';
import { listFilesRoute, readFileRoute, writeFileRoute, fileNativePathRoute, downloadFileRoute, zipFilesRoute, createFileRoute, createFolderRoute, renameEntryRoute, deleteEntryRoute } from './files.js';
import { listAgentsRoute, liveAgentsRoute } from './agents.js';
import { rl } from '../middleware/rateLimit.js';
import { registerBrowserExtensionRoutes } from './browser-extension/index.js';
import { setTokenRoute, bridgeDebugRoute, listConnectorsRoute, activateConnectorRoute, deactivateConnectorRoute } from './internal.js';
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
import { getDailyActivityRoute } from './activity.js';
import { registerCloudDeviceLocalRoutes } from './cloudDevice.js';

export const registerLocalRoutes = (fastify: FastifyInstance): void => {
  // SSE — rate limiting handled inside the handler (connection-based, not request-based)
  fastify.get('/api/events', { config: { rateLimit: false } }, eventsRoute);

  // ── Cloud device (pairing code generation + status, desktop-side) ──
  registerCloudDeviceLocalRoutes(fastify);

  // ── Heavy Tier ──
  // Crux Pro gate for these routes (start-session, init, chat, resume) runs
  // as an onRequest hook in server-local.ts — see isPaidGatedRoute(). That
  // avoids the Fastify TS quirk where adding per-route preHandler collapses
  // RouteGenericInterface back to `unknown`.
  fastify.post('/api/start-session', { config: { rateLimit: rl('heavy') } }, startSessionRoute);
  fastify.post('/api/init', { config: { rateLimit: rl('heavy') } }, initRoute);

  // ── Chat ──
  fastify.post('/api/chat', { config: { rateLimit: rl('chat') } }, chatRoute);
  fastify.post('/api/chat/cancel', { config: { rateLimit: rl('chat') } }, cancelRoute);
  fastify.post('/api/chat/compact', { config: { rateLimit: rl('chat') } }, compactRoute);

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
  fastify.post('/api/sessions/:id/bash-mode', { config: { rateLimit: rl('write') } }, bashModeRoute);
  fastify.post('/api/sessions/:id/bash-approval', { config: { rateLimit: rl('chat') } }, bashApprovalRoute);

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

  // ── MCP (non-OAuth paths only — OAuth start/callback live in routes/hosted.ts) ──
  fastify.get('/api/mcp/available', { config: { rateLimit: rl('read') } }, getAvailableMCPsRoute);
  fastify.get('/api/mcp/all', { config: { rateLimit: rl('read') } }, getAllMCPsRoute);
  fastify.get('/api/mcp/status', { config: { rateLimit: rl('read') } }, getMCPStatusRoute);

  // Must be before :id wildcard routes
  fastify.get('/api/mcp/image-proxy', { config: { rateLimit: rl('proxy') } }, mcpImageProxyRoute);
  fastify.post('/api/mcp/remotion-compile', { config: { rateLimit: rl('heavy') } }, remotionCompileRoute);

  // Chrome bridge health + MCP proxy (used by browser extension agent only, not desktop connector)
  fastify.get('/api/mcp/chrome-browser/health', { config: { rateLimit: rl('read') } }, chromeBridgeHealthRoute);
  registerChromeMcpProxy(fastify);

  // Sanitizing proxy for remote MCP tool schemas (strips empty enum values
  // opencode would otherwise forward to Gemini, which rejects them). Used by
  // opencode's MCP client only; auth handled by the upstream's own Bearer token.
  registerRemoteMcpProxy(fastify);

  // Must be before :id wildcard routes
  fastify.get('/api/mcp/custom', { config: { rateLimit: rl('read') } }, getCustomMCPsRoute);
  fastify.post('/api/mcp/custom', { config: { rateLimit: rl('write') } }, addCustomMCPRoute);
  fastify.put('/api/mcp/custom/:id', { config: { rateLimit: rl('write') } }, updateCustomMCPRoute);
  fastify.delete('/api/mcp/custom/:id', { config: { rateLimit: rl('write') } }, deleteCustomMCPRoute);

  // Custom opencode plugins (literal paths before any :id wildcard)
  fastify.get('/api/plugins/custom', { config: { rateLimit: rl('read') } }, getCustomPluginsRoute);
  fastify.post('/api/plugins/custom', { config: { rateLimit: rl('write') } }, addCustomPluginRoute);
  fastify.put('/api/plugins/custom/:id', { config: { rateLimit: rl('write') } }, updateCustomPluginRoute);
  fastify.delete('/api/plugins/custom/:id', { config: { rateLimit: rl('write') } }, deleteCustomPluginRoute);

  // Google Workspace BYOK + preflight (literal paths — must precede :id wildcards)
  fastify.get('/api/mcp/google/credentials', { config: { rateLimit: rl('read') } }, getGoogleByokStatusRoute);
  fastify.post('/api/mcp/google/credentials', { config: { rateLimit: rl('write') } }, saveGoogleByokRoute);
  fastify.delete('/api/mcp/google/credentials', { config: { rateLimit: rl('write') } }, clearGoogleByokRoute);
  fastify.post('/api/mcp/google/recheck', { config: { rateLimit: rl('write') } }, recheckGoogleCapabilitiesRoute);
  fastify.get('/api/mcp/google/oauth/start', { config: { rateLimit: rl('write') } }, googleOauthStartRoute);
  // Google BYOK callback — runs locally because the token exchange needs the
  // user-supplied client_secret stored in local SQLite. Distinct path from the
  // hosted `/api/mcp/oauth/callback` (which still handles GitHub) so the
  // combined dev process doesn't see a duplicate-route error.
  fastify.get('/api/mcp/google/oauth/callback', { config: { rateLimit: rl('unauthenticated') } }, mcpOAuthCallbackRoute);

  // localOnly opencode_oauth callback (Canva) — terminates here because Canva
  // only allowlists loopback redirect URIs. Distinct path from the hosted
  // `/api/mcp/opencode-oauth/callback` so the unified dev process doesn't see a
  // duplicate-route error. Pairs with getOAuthCallbackUrl() in oauthFlows.ts.
  fastify.get('/api/mcp/opencode-oauth/local-callback', { config: { rateLimit: rl('unauthenticated') } }, opencodeOAuthCallbackRoute);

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
  fastify.get('/api/usage/live-assist/total', { config: { rateLimit: rl('read') } }, getLiveAssistTotalUsageRoute);
  fastify.get('/api/usage/models/:model', { config: { rateLimit: rl('read') } }, getModelUsageRoute);
  fastify.delete('/api/usage', { config: { rateLimit: rl('write') } }, clearUsageRoute);
  fastify.delete('/api/usage/live-assist', { config: { rateLimit: rl('write') } }, clearLiveAssistUsageRoute);

  // ── Model Providers ──
  fastify.get('/api/models/providers', { config: { rateLimit: rl('read') } }, getProvidersRoute);
  fastify.get('/api/models/providers/catalog', { config: { rateLimit: rl('read') } }, getProviderCatalogRoute);
  fastify.post('/api/models/providers/:id/key', { config: { rateLimit: rl('write') } }, saveProviderKeyRoute);
  fastify.delete('/api/models/providers/:id/key', { config: { rateLimit: rl('write') } }, deleteProviderKeyRoute);

  // Local model endpoints (Ollama, LM Studio, ...) — scan sweeps ~17 ports, so it rides the heavy tier
  fastify.post('/api/models/local/scan', { config: { rateLimit: rl('heavy') } }, scanLocalModelsRoute);
  fastify.post('/api/models/local/validate', { config: { rateLimit: rl('write') } }, validateLocalEndpointRoute);
  fastify.get('/api/models/local/endpoints', { config: { rateLimit: rl('read') } }, listLocalEndpointsRoute);
  fastify.post('/api/models/local/endpoints', { config: { rateLimit: rl('write') } }, addLocalEndpointRoute);
  fastify.post('/api/models/local/endpoints/:id/refresh', { config: { rateLimit: rl('write') } }, refreshLocalEndpointRoute);
  fastify.delete('/api/models/local/endpoints/:id', { config: { rateLimit: rl('write') } }, deleteLocalEndpointRoute);

  // ── Subscription auth (bring your own ChatGPT / Copilot / Grok subscription) ──
  // /complete blocks while the user authorizes in their browser, so it rides the
  // heavy tier (long-running) rather than the standard write tier.
  fastify.get('/api/subscriptions', { config: { rateLimit: rl('read') } }, getSubscriptionsRoute);
  fastify.post('/api/subscriptions/:provider/connect', { config: { rateLimit: rl('write') } }, connectSubscriptionRoute);
  fastify.post('/api/subscriptions/:provider/complete', { config: { rateLimit: rl('heavy') } }, completeSubscriptionRoute);
  fastify.delete('/api/subscriptions/:provider', { config: { rateLimit: rl('write') } }, disconnectSubscriptionRoute);

  // ── Live Assist (WebSocket) ──
  // @fastify/websocket is registered in server-local.ts before listen();
  // here we only attach the route handler.
  registerLiveAssistRoute(fastify);

  // ── Live Assist Prefs (REST) ──
  fastify.get('/api/live-assist/prefs', { config: { rateLimit: rl('read') } }, getLiveAssistPrefsRoute);
  fastify.put('/api/live-assist/prefs', { config: { rateLimit: rl('write') } }, putLiveAssistPrefsRoute);
  fastify.delete('/api/live-assist/prefs', { config: { rateLimit: rl('write') } }, deleteLiveAssistPrefsRoute);

  // ── Live Assist Sessions (REST) — backs the search modal + resume flow ──
  fastify.get('/api/live-assist/sessions', { config: { rateLimit: rl('read') } }, listLiveSessionsRoute);
  fastify.get('/api/live-assist/sessions/:id', { config: { rateLimit: rl('read') } }, getLiveSessionRoute);
  fastify.delete('/api/live-assist/sessions/:id', { config: { rateLimit: rl('write') } }, deleteLiveSessionRoute);
  fastify.put('/api/live-assist/sessions/:id/persona', { config: { rateLimit: rl('write') } }, putLiveSessionPersonaRoute);

  // ── Project Files ──
  fastify.get('/api/sessions/:sessionId/files', { config: { rateLimit: rl('read') } }, listFilesRoute);
  fastify.get('/api/sessions/:sessionId/files/zip', { config: { rateLimit: rl('read') } }, zipFilesRoute);
  fastify.get('/api/sessions/:sessionId/file', { config: { rateLimit: rl('read') } }, readFileRoute);
  fastify.put('/api/sessions/:sessionId/file', { config: { rateLimit: rl('write') } }, writeFileRoute);
  fastify.post('/api/sessions/:sessionId/file/create', { config: { rateLimit: rl('write') } }, createFileRoute);
  fastify.post('/api/sessions/:sessionId/folder/create', { config: { rateLimit: rl('write') } }, createFolderRoute);
  fastify.post('/api/sessions/:sessionId/entry/rename', { config: { rateLimit: rl('write') } }, renameEntryRoute);
  fastify.post('/api/sessions/:sessionId/entry/delete', { config: { rateLimit: rl('write') } }, deleteEntryRoute);
  fastify.get('/api/sessions/:sessionId/file/download', { config: { rateLimit: rl('read') } }, downloadFileRoute);
  fastify.get('/api/sessions/:sessionId/file/native-path', { config: { rateLimit: rl('read') } }, fileNativePathRoute);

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

  // ── Activity heatmap (General settings page — per-day user message counts) ──
  fastify.get('/api/activity/daily', { config: { rateLimit: rl('read') } }, getDailyActivityRoute);

  // ── Internal (consumed by Electron main, not frontend) ──
  fastify.post('/api/internal/set-token', { config: { rateLimit: rl('write') } }, setTokenRoute);
  fastify.get('/api/internal/bridge-debug', { config: { rateLimit: rl('read') } }, bridgeDebugRoute);
  // Connector self-service (opencode plugin subprocess → loopback only)
  fastify.get('/api/internal/connectors', { config: { rateLimit: rl('read') } }, listConnectorsRoute);
  fastify.post('/api/internal/connectors/:id/activate', { config: { rateLimit: rl('write') } }, activateConnectorRoute);
  fastify.post('/api/internal/connectors/:id/deactivate', { config: { rateLimit: rl('write') } }, deactivateConnectorRoute);
};
