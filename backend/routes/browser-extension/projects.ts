// routes/browser-extension/projects.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { agentState, type AgentProject } from '../../services/browser-extension/agentState.js';

/**
 * GET /agent/projects
 */
export const listProjectsRoute = async (_req: FastifyRequest, _reply: FastifyReply) => {
  const projects = Array.from(agentState.projects.values());

  // If no projects exist, create a default one
  if (projects.length === 0) {
    const defaultProject: AgentProject = {
      id: 'default',
      name: 'Browser Agent',
      rootPath: path.join(os.homedir(), 'CruxBrowser'),
      preferredCli: 'claude',
      selectedModel: '',
      enableChromeMcp: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    agentState.projects.set('default', defaultProject);
    projects.push(defaultProject);
  }

  return { projects };
};

/**
 * POST /agent/projects
 */
export const createProjectRoute = async (
  req: FastifyRequest<{
    Body: {
      id?: string;
      name: string;
      rootPath?: string;
      preferredCli?: string;
      selectedModel?: string;
      useCcr?: boolean;
      enableChromeMcp?: boolean;
    };
  }>,
  reply: FastifyReply,
) => {
  const { id, name, rootPath, preferredCli, selectedModel, useCcr, enableChromeMcp } = req.body;

  const projectId = id || `proj-${Date.now()}`;
  const existing = agentState.projects.get(projectId);

  const project: AgentProject = {
    id: projectId,
    name: name || existing?.name || 'Browser Agent',
    rootPath: rootPath || existing?.rootPath || path.join(os.homedir(), 'CruxBrowser'),
    preferredCli: preferredCli ?? existing?.preferredCli,
    selectedModel: selectedModel ?? existing?.selectedModel,
    useCcr: useCcr ?? existing?.useCcr,
    enableChromeMcp: enableChromeMcp ?? existing?.enableChromeMcp ?? true,
    createdAt: existing?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  agentState.projects.set(projectId, project);
  return { project };
};

/**
 * POST /agent/projects/validate-path
 */
export const validatePathRoute = async (
  req: FastifyRequest<{ Body: { rootPath: string } }>,
  reply: FastifyReply,
) => {
  const { rootPath } = req.body;
  if (!rootPath) return { valid: false, error: 'Path is required' };

  const absolute = path.resolve(rootPath);
  const exists = fs.existsSync(absolute);

  return {
    valid: true,
    absolute,
    needsCreation: !exists,
  };
};

/**
 * POST /agent/projects/default-root
 */
export const defaultRootRoute = async (
  req: FastifyRequest<{ Body: { projectName?: string } }>,
  reply: FastifyReply,
) => {
  const { projectName } = req.body;
  const name = projectName || 'CruxBrowser';
  return { path: path.join(os.homedir(), name) };
};

/**
 * GET /agent/projects/:projectId/sessions
 */
export const listProjectSessionsRoute = async (
  req: FastifyRequest<{ Params: { projectId: string } }>,
  reply: FastifyReply,
) => {
  const { projectId } = req.params;
  const sessions = Array.from(agentState.sessions.values())
    .filter(s => s.projectId === projectId)
    .map(s => ({
      id: s.id,
      projectId: s.projectId,
      name: s.name,
      engineName: s.engineName,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
    }));

  return { sessions };
};

/**
 * POST /agent/projects/:projectId/sessions
 */
export const createProjectSessionRoute = async (
  req: FastifyRequest<{
    Params: { projectId: string };
    Body: { engineName?: string; name?: string };
  }>,
  reply: FastifyReply,
) => {
  const { projectId } = req.params;
  const { engineName, name } = req.body;

  const sessionId = `agent-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  // Create a placeholder session entry — OpenCode is spawned lazily on first /act call
  const username = (req as any).authUser?.slug || '';
  const session = {
    id: sessionId,
    projectId,
    name: name || 'Browser Session',
    title: null as string | null,
    engineName: engineName || 'claude',
    provider: '',
    model: '',
    username,
    opencodeState: null,
    messages: [],
    sseClients: new Set<any>(),
    activeRequestId: null,
    currentAssistantMessageId: null,
    sdkToDbMessageId: new Map(),
    streamBuffer: '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  agentState.sessions.set(sessionId, session);

  return {
    session: {
      id: session.id,
      projectId: session.projectId,
      name: session.name,
      engineName: session.engineName,
      createdAt: session.createdAt,
    },
  };
};
