// config/agentLoader.ts
// File-based agent loader: reads .agents/<name>/<name>.md files with YAML frontmatter,
// produces SDK-compatible AgentConfig objects with correct field names
// (prompt, permission, steps — not the deprecated systemPrompt/tools/maxSteps).

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { parse as parseYaml } from 'yaml';
import { createLogger } from '../utils/logger.js';
import { PROJECT_ROOT } from './env.js';

const log = createLogger('AGENTS');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ── Types ──

// Injected via OPENCODE_CONFIG_CONTENT — must use SDK v2 field names (prompt, permission, steps), not deprecated ones.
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

// Shape matches the previous agentRegistry — changing fields will break API consumers.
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

function parseFrontmatterAndBody(content: string): { frontmatter: AgentFrontmatter; body: string } {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!match) {
    throw new Error('Agent file missing YAML frontmatter (must start with --- and end with ---)');
  }
  const frontmatter = parseYaml(match[1]) as AgentFrontmatter;
  const body = match[2].trim();
  return { frontmatter, body };
}

function validateFrontmatter(frontmatter: AgentFrontmatter, filePath: string): void {
  const required: (keyof AgentFrontmatter)[] = ['name', 'displayName', 'description', 'mode', 'color'];
  for (const key of required) {
    if (!frontmatter[key]) {
      throw new Error(`Agent file ${filePath} missing required frontmatter field: ${key}`);
    }
  }
  if (frontmatter.mode !== 'primary' && frontmatter.mode !== 'subagent') {
    throw new Error(`Agent file ${filePath} has invalid mode: ${frontmatter.mode} (must be "primary" or "subagent")`);
  }
}

// ── SDK-provided agents ──
// Built into the SDK — included here so chat.ts validation accepts them alongside custom agents.
const SDK_AGENT_IDS = ['build', 'planner'];

// ── Loading ──
// Cache because the SDK has no runtime agent-add API — once an OpenCode
// subprocess is spawned, its agent set is frozen until restart. So mid-chat
// `getAgentIds()` lookups can safely use the cache: a new file appearing
// can't possibly affect an in-flight session anyway.
//
// We refresh only at moments where fresh data CAN matter:
//   • `buildAgentConfig()` — runs at session spawn, the one moment a new
//     subprocess will see the new agent set.
//   • `getAgentDefinitions({ refresh: true })` — for the listing endpoints,
//     so the user gets live filesystem state when they ask.

let cachedDefinitions: CruxAgentDefinition[] | null = null;

// Falls back to the first .md file if <dirName>.md doesn't exist.
function findAgentFile(dirPath: string, dirName: string): string | null {
  const preferredFile = path.join(dirPath, `${dirName}.md`);
  if (fs.existsSync(preferredFile)) return preferredFile;

  const mdFiles = fs.readdirSync(dirPath).filter(filename => filename.endsWith('.md'));
  return mdFiles.length > 0 ? path.join(dirPath, mdFiles[0]) : null;
}

function readAgentsFromDisk(): CruxAgentDefinition[] {
  const agentsDir = path.resolve(PROJECT_ROOT, '.agents');
  if (!fs.existsSync(agentsDir)) {
    log.warn(`.agents/ directory not found at ${agentsDir}`);
    return [];
  }

  const entries = fs.readdirSync(agentsDir, { withFileTypes: true });
  const subdirs = entries.filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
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

  log.debug(`readAgentsFromDisk: ${definitions.length} from .agents/, plus SDK agents [${SDK_AGENT_IDS.join(', ')}]`);
  return definitions;
}

/**
 * Expected directory structure:
 *   .agents/
 *     build/build.md
 *     reviewer/reviewer.md
 *
 * Pass `refresh: true` to bust the cache. Default is cached read.
 */
export function loadAgents(options: { refresh?: boolean } = {}): CruxAgentDefinition[] {
  if (options.refresh || !cachedDefinitions) {
    cachedDefinitions = readAgentsFromDisk();
  }
  return cachedDefinitions;
}

// ── Exports (same API surface as previous agentRegistry) ──

// Called at session spawn — refresh so the new subprocess sees the live
// filesystem state.
export const buildAgentConfig = (): Record<string, AgentConfig> => {
  const definitions = loadAgents({ refresh: true });
  const config: Record<string, AgentConfig> = {};
  for (const definition of definitions) {
    config[definition.id] = { ...definition.config };
  }

  for (const [id, agentConfig] of Object.entries(config)) {
    log.debug(`Config for "${id}": mode=${agentConfig.mode}, steps=${agentConfig.steps ?? '-'}, permission=${JSON.stringify(agentConfig.permission ?? {})}, prompt=${agentConfig.prompt ? agentConfig.prompt.substring(0, 60) + '...' : 'none'}`);
  }

  return config;
};

// Listing endpoints want a fresh read so users see live filesystem state.
export const getAgentDefinitions = (options: { refresh?: boolean } = { refresh: true }): CruxAgentDefinition[] => {
  return loadAgents(options);
};

// Mid-chat validation — cached lookup, no per-message disk I/O.
export const getAgentDefinition = (id: string): CruxAgentDefinition | undefined => {
  return loadAgents().find(agent => agent.id === id);
};

export const getAgentIds = (): Set<string> => {
  return new Set([...SDK_AGENT_IDS, ...loadAgents().map(agent => agent.id)]);
};
