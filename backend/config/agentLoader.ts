// config/agentLoader.ts
// File-based agent loader: reads .agents/<name>/<name>.md files with YAML frontmatter,
// produces SDK-compatible AgentConfig objects with correct field names
// (prompt, permission, steps — not the deprecated systemPrompt/tools/maxSteps).

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { parse as parseYaml } from 'yaml';
import { createLogger } from '../utils/logger.js';

const log = createLogger('AGENTS');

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
// These agents are built into the OpenCode SDK and shouldn't be redefined.
// We include their IDs so chat.ts validation accepts them alongside our custom agents.
const SDK_AGENT_IDS = ['build', 'planner'];

// ── Loading ──

let cachedDefinitions: CruxAgentDefinition[] | null = null;
let cachedMap: Map<string, CruxAgentDefinition> | null = null;
let cachedIds: Set<string> | null = null;

/**
 * Find the agent .md file inside a subdirectory.
 * Looks for <dirName>.md first, then falls back to the first .md file found.
 */
function findAgentFile(dirPath: string, dirName: string): string | null {
  const preferredFile = path.join(dirPath, `${dirName}.md`);
  if (fs.existsSync(preferredFile)) return preferredFile;

  const mdFiles = fs.readdirSync(dirPath).filter(f => f.endsWith('.md'));
  return mdFiles.length > 0 ? path.join(dirPath, mdFiles[0]) : null;
}

/**
 * Read all agent definitions from backend/.agents/<name>/<name>.md,
 * parse YAML frontmatter + markdown body, return CruxAgentDefinition[].
 *
 * Directory structure:
 *   .agents/
 *     build/build.md
 *     reviewer/reviewer.md
 *     ...
 */
export function loadAgents(): CruxAgentDefinition[] {
  if (cachedDefinitions) return cachedDefinitions;

  const agentsDir = path.resolve(__dirname, '../.agents');
  if (!fs.existsSync(agentsDir)) {
    log.warn(`.agents/ directory not found at ${agentsDir}`);
    cachedDefinitions = [];
    cachedMap = new Map();
    cachedIds = new Set();
    return cachedDefinitions;
  }

  const entries = fs.readdirSync(agentsDir, { withFileTypes: true });
  const subdirs = entries.filter(e => e.isDirectory()).map(e => e.name).sort();
  const definitions: CruxAgentDefinition[] = [];

  for (const dirName of subdirs) {
    const dirPath = path.join(agentsDir, dirName);
    const agentFile = findAgentFile(dirPath, dirName);

    if (!agentFile) {
      log.warn(`No .md file found in .agents/${dirName}/, skipping`);
      continue;
    }

    const content = fs.readFileSync(agentFile, 'utf-8');
    const relPath = `${dirName}/${path.basename(agentFile)}`;

    try {
      const { frontmatter, body } = parseFrontmatterAndBody(content);
      validateFrontmatter(frontmatter, relPath);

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
      log.error(`Failed to parse ${relPath}:`, (err as Error).message);
    }
  }

  cachedDefinitions = definitions;
  cachedMap = new Map(definitions.map(d => [d.id, d]));
  cachedIds = new Set([...SDK_AGENT_IDS, ...definitions.map(d => d.id)]);

  log.info(`Loaded ${definitions.length} agents from .agents/: ${definitions.map(d => d.id).join(', ')}`);
  log.info(`SDK-provided agents: ${SDK_AGENT_IDS.join(', ')}`);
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
    log.debug(`Config for "${id}": mode=${cfg.mode}, steps=${cfg.steps ?? '-'}, permission=${JSON.stringify(cfg.permission ?? {})}, prompt=${cfg.prompt ? cfg.prompt.substring(0, 60) + '...' : 'none'}`);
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
