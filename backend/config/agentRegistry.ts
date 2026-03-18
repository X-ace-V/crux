// config/agentRegistry.ts
// Thin re-export wrapper — all logic now lives in agentLoader.ts.
// Kept to preserve existing import paths (opencode.ts, chat.ts, agents.ts).

export {
  buildAgentConfig,
  getAgentDefinitions,
  getAgentDefinition,
  getAgentIds,
} from './agentLoader.js';

export type { CruxAgentDefinition, AgentConfig } from './agentLoader.js';
