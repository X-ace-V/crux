// routes/agents.ts
// Agent API routes — read-only, informational endpoints for the swarm registry.

import type { FastifyRequest, FastifyReply } from 'fastify';
import { getAgentDefinitions } from '../config/agentRegistry.js';
import { globalState } from '../state.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('AGENTS');

// GET /api/agents — list all agent definitions from the static registry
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

// GET /api/agents/live — queries running OpenCode server, falls back to static registry
export const liveAgentsRoute = async (_req: FastifyRequest, reply: FastifyReply) => {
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
