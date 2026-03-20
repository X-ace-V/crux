// routes/agents.ts
// Agent API routes — read-only, informational endpoints for the swarm registry.

import type { FastifyRequest, FastifyReply } from 'fastify';
import { getAgentDefinitions } from '../config/agentRegistry.js';
import { globalState } from '../state.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('AGENTS');

/**
 * GET /api/agents — List all agent definitions from the static registry
 */
export const listAgentsRoute = async (_req: FastifyRequest, _reply: FastifyReply) => {
  const definitions = getAgentDefinitions();

  return definitions.map(def => ({
    id: def.id,
    displayName: def.displayName,
    role: def.role,
    mode: def.mode,
    color: def.color,
    steps: def.steps ?? null,
  }));
};

/**
 * GET /api/agents/live — Query running OpenCode server for live agent info,
 * falls back to static registry if no active session or query fails.
 */
export const liveAgentsRoute = async (_req: FastifyRequest, reply: FastifyReply) => {
  // Try to get live agent info from a running OpenCode server
  const activeState = globalState.activeSessionId
    ? globalState.sessions.get(globalState.activeSessionId)
    : undefined;

  if (activeState?.client) {
    try {
      const res: any = await activeState.client.app.agents();
      const liveAgents = res.data || res;

      if (liveAgents && typeof liveAgents === 'object') {
        return { source: 'live', agents: liveAgents };
      }
    } catch (err) {
      log.warn('Failed to query live agents, falling back to registry:', (err as Error).message);
    }
  }

  // Fall back to static registry
  const definitions = getAgentDefinitions();
  return {
    source: 'registry',
    agents: definitions.map(def => ({
      id: def.id,
      displayName: def.displayName,
      role: def.role,
      mode: def.mode,
      color: def.color,
      steps: def.steps ?? null,
    })),
  };
};
