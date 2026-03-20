// routes/index.ts
import type { FastifyInstance } from 'fastify';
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
} from './sessions/sessions.js';
import { uploadImageRoute } from './upload.js';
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
  getSessionUsageRoute,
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

export const registerRoutes = (fastify: FastifyInstance): void => {
  // Auth routes (must be registered before other routes so /api/auth/* is matched)
  registerAuthRoutes(fastify);
  fastify.get('/api/events', eventsRoute);
  fastify.post('/api/start-session', startSessionRoute);
  fastify.post('/api/init', initRoute);
  fastify.post('/api/chat', chatRoute);
  fastify.post('/api/chat/cancel', cancelRoute);

  // Session routes
  fastify.get('/api/sessions', listSessionsRoute);
  fastify.post('/api/sessions', createSessionRoute);
  fastify.get('/api/sessions/:id', getSessionRoute);
  fastify.patch('/api/sessions/:id', updateSessionRoute);
  fastify.delete('/api/sessions/:id', deleteSessionRoute);
  fastify.get('/api/sessions/:id/messages', getMessagesRoute);
  fastify.post('/api/sessions/:id/resume', resumeSessionRoute);
  fastify.post('/api/upload/image', uploadImageRoute);

  // --- Agent Routes ---
  fastify.get('/api/agents', listAgentsRoute);
  fastify.get('/api/agents/live', liveAgentsRoute);

  // --- Connector Status Routes (legacy) ---
  fastify.get('/api/connectors', getConnectorsRoute);
  fastify.post('/api/connectors/:service/disconnect', disconnectRoute);
  fastify.get('/api/connectors/:service/status', getStatusRoute);

  // --- MCP Routes ---
  // OpenCode handles OAuth for all MCPs using configured credentials
  fastify.get('/api/mcp/available', getAvailableMCPsRoute);   // Connected MCPs only
  fastify.get('/api/mcp/all', getAllMCPsRoute);               // All MCPs with status
  fastify.get('/api/mcp/status', getMCPStatusRoute);          // OpenCode MCP status

  // MCP image proxy (must be before :id wildcard routes)
  fastify.get('/api/mcp/image-proxy', mcpImageProxyRoute);

  // Remotion compile route (must be before :id wildcard routes)
  fastify.post('/api/mcp/remotion-compile', remotionCompileRoute);

  // Chrome bridge health route (must be before :id wildcard routes)
  fastify.get('/api/mcp/chrome-browser/health', chromeBridgeHealthRoute);

  // Chrome bridge MCP proxy (intercepts GET→405 so OpenCode doesn't fail on SSE)
  registerChromeMcpProxy(fastify);

  // Custom MCP management (must be before :id wildcard routes)
  fastify.get('/api/mcp/custom', getCustomMCPsRoute);          // List custom MCPs
  fastify.post('/api/mcp/custom', addCustomMCPRoute);          // Add custom MCP
  fastify.put('/api/mcp/custom/:id', updateCustomMCPRoute);    // Update custom MCP
  fastify.delete('/api/mcp/custom/:id', deleteCustomMCPRoute); // Delete custom MCP

  // Unified MCP OAuth routes (must be before :id wildcard routes)
  fastify.get('/api/mcp/oauth/callback', mcpOAuthCallbackRoute);                // custom_oauth callback
  fastify.get('/api/mcp/opencode-oauth/callback', opencodeOAuthCallbackRoute);  // opencode_oauth callback (DCR + PKCE)
  fastify.get('/api/mcp/:id/oauth/start', mcpOAuthStartRoute);                  // Start OAuth for a specific MCP

  // Connect/disconnect (plus menu — actually loads/unloads tools, one at a time)
  fastify.post('/api/mcp/:id/connect', connectMCPRoute);      // Connect MCP (triggers OAuth if needed)
  fastify.post('/api/mcp/:id/disconnect', disconnectMCPRoute); // Disconnect MCP

  // --- Skills Routes ---
  fastify.get('/api/skills/all', getAllSkillsRoute);                // All skills (built-in + custom)
  fastify.get('/api/skills/projects', getSkillProjectsRoute);      // Registered project folders
  fastify.get('/api/skills/custom', getCustomSkillsRoute);         // List custom skills
  fastify.post('/api/skills/custom', addCustomSkillRoute);         // Upload custom skill
  fastify.get('/api/skills/custom/:id', getCustomSkillRoute);      // Get single custom skill
  fastify.put('/api/skills/custom/:id', updateCustomSkillRoute);   // Update custom skill metadata
  fastify.put('/api/skills/custom/:id/content', updateSkillContentRoute); // Update SKILL.md content
  fastify.delete('/api/skills/custom/:id', deleteCustomSkillRoute); // Delete custom skill
  fastify.get('/api/skills/:name/content', getSkillContentRoute);  // Get skill content by name (wildcard last)

  // --- Usage Routes ---
  fastify.get('/api/usage', getUsageSummaryRoute);                         // Overall usage summary
  fastify.get('/api/usage/total', getTotalUsageRoute);                     // Stored total usage (fast read)
  fastify.get('/api/usage/sessions/:sessionId', getSessionUsageRoute);     // Usage for a session
  fastify.get('/api/usage/models/:model', getModelUsageRoute);             // Usage for a model
  fastify.delete('/api/usage', clearUsageRoute);                           // Clear all usage data

  // --- Model Provider Routes ---
  fastify.get('/api/models/providers', getProvidersRoute);
  fastify.post('/api/models/providers/:id/key', saveProviderKeyRoute);
  fastify.delete('/api/models/providers/:id/key', deleteProviderKeyRoute);

  // --- Audio Transcription ---
  fastify.post('/api/audio/transcribe', transcribeRoute);

  // --- Project File Routes ---
  fastify.get('/api/sessions/:sessionId/files', listFilesRoute);
  fastify.get('/api/sessions/:sessionId/file', readFileRoute);

  // --- Channel Integration Routes ---
  registerChannelRoutes(fastify);
};
