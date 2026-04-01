// routes/browser-extension/extensionProjects.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { extensionState, type ExtensionProject, type ExtensionSession } from '../../services/browser-extension/extensionState.js';

// GET /agent/projects
export const listProjectsRoute = async (_req: FastifyRequest, _reply: FastifyReply) => {
  const projects = Array.from(extensionState.projects.values());

  if (projects.length === 0) {
    const defaultProject: ExtensionProject = {
      id: 'default',
      name: 'Browser Agent',
      rootPath: path.join(os.homedir(), 'CruxBrowser'),
      preferredCli: 'claude',
      selectedModel: '',
      enableChromeMcp: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    extensionState.projects.set('default', defaultProject);
    projects.push(defaultProject);
  }

  return { projects };
};

// POST /agent/projects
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
  const existingProject = extensionState.projects.get(projectId);

  const project: ExtensionProject = {
    id: projectId,
    name: name || existingProject?.name || 'Browser Agent',
    rootPath: rootPath || existingProject?.rootPath || path.join(os.homedir(), 'CruxBrowser'),
    preferredCli: preferredCli ?? existingProject?.preferredCli,
    selectedModel: selectedModel ?? existingProject?.selectedModel,
    useCcr: useCcr ?? existingProject?.useCcr,
    enableChromeMcp: enableChromeMcp ?? existingProject?.enableChromeMcp ?? true,
    createdAt: existingProject?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  extensionState.projects.set(projectId, project);
  return { project };
};

// POST /agent/projects/validate-path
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

// POST /agent/projects/default-root
export const defaultRootRoute = async (
  req: FastifyRequest<{ Body: { projectName?: string } }>,
  reply: FastifyReply,
) => {
  const { projectName } = req.body;
  const name = projectName || 'CruxBrowser';
  return { path: path.join(os.homedir(), name) };
};

// GET /agent/projects/:projectId/sessions
export const listProjectSessionsRoute = async (
  req: FastifyRequest<{ Params: { projectId: string } }>,
  reply: FastifyReply,
) => {
  const { projectId } = req.params;
  const sessions = Array.from(extensionState.sessions.values())
    .filter(extensionSession => extensionSession.projectId === projectId)
    .map(extensionSession => ({
      id: extensionSession.id,
      projectId: extensionSession.projectId,
      name: extensionSession.name,
      engineName: extensionSession.engineName,
      createdAt: extensionSession.createdAt,
      updatedAt: extensionSession.updatedAt,
    }));

  return { sessions };
};

// POST /agent/projects/:projectId/sessions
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

  const username = (req as any).authUser?.slug || '';
  const session: ExtensionSession = {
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
    sseClients: new Set(),
    activeRequestId: null,
    currentAssistantMessageId: null,
    sdkToDbMessageId: new Map(),
    streamBuffer: '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  extensionState.sessions.set(sessionId, session);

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
