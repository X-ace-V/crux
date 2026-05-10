// routes/agents.ts
// Agent API routes — read-only, informational endpoints for the swarm registry.

import type { FastifyRequest, FastifyReply } from 'fastify';
import { getAgentDefinitions } from '../config/agentRegistry.js';
import { getAnySessionWithClient } from '../services/session/sessionManager.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('AGENTS');

interface AgentListEntry {
  id: string;
  displayName: string;
  role: string;
  mode: string;
  color: string;
  steps: number | null;
}

// Project-folder agents (from `<cwd>/.agents/`) are discovered by OpenCode
// itself — Crux's bundled registry doesn't see them. Merge the live SDK list
// in so the listing surfaces both bundled + project agents.
const mergeWithLiveAgents = async (bundled: AgentListEntry[]): Promise<AgentListEntry[]> => {
  const activeState = getAnySessionWithClient();
  if (!activeState?.client) return bundled;

  try {
    const res: any = await activeState.client.app.agents();
    const liveData = res?.data ?? res;
    if (!liveData || typeof liveData !== 'object') return bundled;

    const knownIds = new Set(bundled.map(agent => agent.id));
    const liveEntries: AgentListEntry[] = [];

    // SDK may return Record<id, agent> or Agent[] — handle both.
    const liveItems = Array.isArray(liveData)
      ? liveData
      : Object.entries(liveData).map(([id, value]) => ({ id, ...(value as object) }));

    for (const raw of liveItems) {
      const item = raw as any;
      const id = item.id ?? item.name;
      if (!id || knownIds.has(id)) continue;

      liveEntries.push({
        id,
        displayName: item.displayName ?? item.display_name ?? item.name ?? id,
        role: item.description ?? item.role ?? '',
        mode: item.mode ?? 'subagent',
        color: item.color ?? '#9D7BFF',
        steps: typeof item.steps === 'number' ? item.steps : null,
      });
    }

    return [...bundled, ...liveEntries];
  } catch (err) {
    log.warn(`Live agent merge failed, returning bundled only: ${(err as Error).message}`);
    return bundled;
  }
};

// GET /api/agents — bundled registry + project-folder agents discovered by the
// live SDK in the user's working directory. Refreshes the registry on every
// call (cheap — listing is rare; correctness matters).
export const listAgentsRoute = async (_req: FastifyRequest, _reply: FastifyReply) => {
  const bundled = getAgentDefinitions().map(def => ({
    id: def.id,
    displayName: def.displayName,
    role: def.role,
    mode: def.mode,
    color: def.color,
    steps: def.steps ?? null,
  }));

  return mergeWithLiveAgents(bundled);
};

// GET /api/agents/live — queries running OpenCode server, falls back to static registry
export const liveAgentsRoute = async (_req: FastifyRequest, reply: FastifyReply) => {
  const activeState = getAnySessionWithClient();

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
