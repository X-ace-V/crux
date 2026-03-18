// config/agentLoader.ts
// File-based agent loader: reads .agents/*.md files with YAML frontmatter,
// produces SDK-compatible AgentConfig objects with correct field names
// (prompt, permission, steps — not the deprecated systemPrompt/tools/maxSteps).

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { parse as parseYaml } from 'yaml';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ── Types ──

/**
 * SDK-compatible agent config (injected via OPENCODE_CONFIG_CONTENT).
 * Uses correct SDK v2 field names: prompt, permission, steps.
 */
export interface AgentConfig {
  prompt?: string;
  description?: string;
  mode?: 'subagent' | 'primary' | 'all';
  color?: string;
  steps?: number;
  permission?: PermissionConfig;
  model?: string;
  disable?: boolean;
  hidden?: boolean;
}

export interface PermissionConfig {
  read?: PermissionValue;
  edit?: PermissionValue;
  bash?: PermissionValue;
  task?: PermissionValue;
  websearch?: PermissionLevel;
  webfetch?: PermissionLevel;
  external_directory?: PermissionValue;
  glob?: PermissionValue;
  grep?: PermissionValue;
  list?: PermissionValue;
}

type PermissionLevel = 'ask' | 'allow' | 'deny';
type PermissionValue = PermissionLevel | Record<string, PermissionLevel>;

/**
 * Extended definition used for API responses and internal lookups.
 * Keeps backward compatibility with the previous agentRegistry shape.
 */
export interface CruxAgentDefinition {
  id: string;
  displayName: string;
  role: string;         // maps from frontmatter `description`
  mode: 'primary' | 'subagent';
  color: string;
  steps?: number;
  config: AgentConfig;  // full SDK config for OPENCODE_CONFIG_CONTENT
}

// ── YAML frontmatter schema ──

interface AgentFrontmatter {
  name: string;
  displayName: string;
  description: string;
  mode: 'primary' | 'subagent';
  color: string;
  steps?: number;
  permission?: PermissionConfig;
}

// ── Parsing ──

/**
 * Parse a markdown file with YAML frontmatter delimited by `---`.
 * Returns the parsed frontmatter object and the markdown body.
 */
function parseFrontmatterAndBody(content: string): { frontmatter: AgentFrontmatter; body: string } {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!match) {
    throw new Error('Agent file missing YAML frontmatter (must start with --- and end with ---)');
  }
  const frontmatter = parseYaml(match[1]) as AgentFrontmatter;
  const body = match[2].trim();
  return { frontmatter, body };
}

/**
 * Validate required frontmatter fields.
 */
function validateFrontmatter(fm: AgentFrontmatter, filePath: string): void {
  const required: (keyof AgentFrontmatter)[] = ['name', 'displayName', 'description', 'mode', 'color'];
  for (const key of required) {
    if (!fm[key]) {
      throw new Error(`Agent file ${filePath} missing required frontmatter field: ${key}`);
    }
  }
  if (fm.mode !== 'primary' && fm.mode !== 'subagent') {
    throw new Error(`Agent file ${filePath} has invalid mode: ${fm.mode} (must be "primary" or "subagent")`);
  }
}

// ── SDK-provided agents ──
// These agents are built into the OpenCode SDK (build = orchestrator, planner = architecture).
// We don't define config for them, but we include their IDs for validation purposes.

const SDK_AGENT_IDS = ['build', 'planner'];

// ── Loading ──

let cachedDefinitions: CruxAgentDefinition[] | null = null;
let cachedMap: Map<string, CruxAgentDefinition> | null = null;
let cachedIds: Set<string> | null = null;

/**
 * Read all .md files from backend/.agents/, parse frontmatter + body,
 * and return an array of CruxAgentDefinition.
 */
export function loadAgents(): CruxAgentDefinition[] {
  if (cachedDefinitions) return cachedDefinitions;

  const agentsDir = path.resolve(__dirname, '../.agents');
  if (!fs.existsSync(agentsDir)) {
    console.warn(`[AGENTS] .agents/ directory not found at ${agentsDir}`);
    cachedDefinitions = [];
    cachedMap = new Map();
    cachedIds = new Set();
    return cachedDefinitions;
  }

  const files = fs.readdirSync(agentsDir).filter(f => f.endsWith('.md')).sort();
  const definitions: CruxAgentDefinition[] = [];

  for (const file of files) {
    const filePath = path.join(agentsDir, file);
    const content = fs.readFileSync(filePath, 'utf-8');

    try {
      const { frontmatter, body } = parseFrontmatterAndBody(content);
      validateFrontmatter(frontmatter, file);

      // Build SDK-compatible AgentConfig
      const config: AgentConfig = {};
      if (body) config.prompt = body;
      if (frontmatter.description) config.description = frontmatter.description;
      if (frontmatter.mode) config.mode = frontmatter.mode;
      if (frontmatter.color) config.color = frontmatter.color;
      if (frontmatter.steps !== undefined) config.steps = frontmatter.steps;
      if (frontmatter.permission) config.permission = frontmatter.permission;

      definitions.push({
        id: frontmatter.name,
        displayName: frontmatter.displayName,
        role: frontmatter.description,
        mode: frontmatter.mode,
        color: frontmatter.color,
        steps: frontmatter.steps,
        config,
      });
    } catch (err) {
      console.error(`[AGENTS] Failed to parse ${file}:`, (err as Error).message);
    }
  }

  cachedDefinitions = definitions;
  cachedMap = new Map(definitions.map(d => [d.id, d]));
  // Include SDK-provided agent IDs so validation in chat.ts accepts them
  cachedIds = new Set([...SDK_AGENT_IDS, ...definitions.map(d => d.id)]);

  console.log(`[AGENTS] Loaded ${definitions.length} custom agents from .agents/: ${definitions.map(d => d.id).join(', ')}`);
  console.log(`[AGENTS] SDK-provided agents: ${SDK_AGENT_IDS.join(', ')}`);
  return cachedDefinitions;
}

// ── Exports (same API surface as previous agentRegistry) ──

/**
 * Build the `agent` section for OPENCODE_CONFIG_CONTENT.
 * Returns Record<agentId, AgentConfig> consumed by the OpenCode SDK.
 */
export const buildAgentConfig = (): Record<string, AgentConfig> => {
  const definitions = loadAgents();
  const config: Record<string, AgentConfig> = {};
  for (const def of definitions) {
    config[def.id] = { ...def.config };
  }

  // Log agent config summary so we can verify what's being injected into the SDK
  for (const [id, cfg] of Object.entries(config)) {
    console.log(`[AGENTS] Config for "${id}": mode=${cfg.mode}, steps=${cfg.steps ?? '-'}, permission=${JSON.stringify(cfg.permission ?? {})}, prompt=${cfg.prompt ? cfg.prompt.substring(0, 60) + '...' : 'none'}`);
  }

  return config;
};

/**
 * Return all agent definitions (for API responses).
 */
export const getAgentDefinitions = (): CruxAgentDefinition[] => {
  return loadAgents();
};

/**
 * Look up a single agent definition by ID.
 */
export const getAgentDefinition = (id: string): CruxAgentDefinition | undefined => {
  loadAgents();
  return cachedMap!.get(id);
};

/**
 * Get the set of valid agent IDs (for validation).
 */
export const getAgentIds = (): Set<string> => {
  loadAgents();
  return cachedIds!;
};
