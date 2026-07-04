// routes/browser-extension/extensionProjects.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { extensionState, getUserProjects, getUserSessions, type ExtensionProject, type ExtensionSession } from '../../services/browser-extension/extensionState.js';
import { warmExtensionSession } from '../../services/browser-extension/extensionSessionManager.js';
import { getAllProviderKeys } from '../../services/storage/apiKeys.js';
import { getDefaultModelForProvider } from '../../config/modelConfig.js';
import { getUserPaths } from '../../config.js';

// The browser-agent spawn cwd is always getUserPaths(username).browserAgentDir,
// so a project's rootPath must resolve to a location inside that per-user dir.
// Treat the client value as a path relative to browserAgentDir and reject
// anything that escapes it (absolute paths, `..` traversal). Returns undefined
// for an invalid value so the caller can fall back to the default.
const sanitizeRootPath = (username: string, rootPath?: string): string | undefined => {
  if (rootPath == null || rootPath === '') return undefined;
  const base = getUserPaths(username).browserAgentDir;
  const resolved = path.resolve(base, rootPath);
  const rel = path.relative(base, resolved);
  if (rel !== '' && (rel.startsWith('..') || path.isAbsolute(rel))) return undefined;
  return resolved;
};

// GET /agent/projects
export const listProjectsRoute = async (req: FastifyRequest, reply: FastifyReply) => {
  const username = (req as any).authUser?.slug;
  if (!username) return reply.code(401).send({ error: 'Authentication required' });
  const projects = getUserProjects(username);

  if (projects.length === 0) {
    const defaultProject: ExtensionProject = {
      id: 'default',
      name: 'Browser Agent',
      rootPath: path.join(os.homedir(), 'CruxBrowser'),
      preferredCli: 'claude',
      selectedModel: '',
      enableChromeMcp: true,
      username,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    extensionState.projects.set(`${username}:default`, defaultProject);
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
  const username = (req as any).authUser?.slug;
  if (!username) return reply.code(401).send({ error: 'Authentication required' });
  // Whitelist only the fields a client is allowed to set; ignore anything else
  // in the body. rootPath is additionally validated below.
  const { id, name, rootPath, preferredCli, selectedModel, useCcr, enableChromeMcp } = req.body;

  const projectId = id || `proj-${Date.now()}`;
  const mapKey = `${username}:${projectId}`;
  const existingProject = extensionState.projects.get(mapKey);

  const safeRootPath = sanitizeRootPath(username, rootPath);

  const project: ExtensionProject = {
    id: projectId,
    name: name || existingProject?.name || 'Browser Agent',
    rootPath: safeRootPath || existingProject?.rootPath || getUserPaths(username).browserAgentDir,
    preferredCli: preferredCli ?? existingProject?.preferredCli,
    selectedModel: selectedModel ?? existingProject?.selectedModel,
    useCcr: useCcr ?? existingProject?.useCcr,
    enableChromeMcp: enableChromeMcp ?? existingProject?.enableChromeMcp ?? true,
    username,
    createdAt: existingProject?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  extensionState.projects.set(mapKey, project);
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
  const username = (req as any).authUser?.slug;
  if (!username) return reply.code(401).send({ error: 'Authentication required' });
  const { projectName } = req.body;
  // Return the per-user browser-agent dir (or a subfolder for a named project)
  // instead of the server process home directory.
  const base = getUserPaths(username).browserAgentDir;
  return { path: projectName ? path.join(base, projectName) : base };
};

// GET /agent/projects/:projectId/sessions
export const listProjectSessionsRoute = async (
  req: FastifyRequest<{ Params: { projectId: string } }>,
  reply: FastifyReply,
) => {
  const username = (req as any).authUser?.slug;
  if (!username) return reply.code(401).send({ error: 'Authentication required' });
  const { projectId } = req.params;
  const sessions = getUserSessions(username)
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
  const username = (req as any).authUser?.slug;
  if (!username) return reply.code(401).send({ error: 'Authentication required' });

  const { projectId } = req.params;
  const { engineName, name } = req.body;

  const sessionId = `agent-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const userId = (req as any).authUser?.id ?? null;
  const session: ExtensionSession = {
    id: sessionId,
    projectId,
    name: name || 'Browser Session',
    title: null as string | null,
    engineName: engineName || 'claude',
    provider: '',
    model: '',
    username,
    userId,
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

  // Pre-spawn OpenCode + Chrome MCP in the background so the first message
  // lands on a warm session. Use the first available provider as a placeholder —
  // the chat handler reconciles the real provider/model on first message.
  const keys = getAllProviderKeys(username);
  if (keys.length > 0) {
    const warmupProvider = keys[0].id;
    const warmupModel = getDefaultModelForProvider(warmupProvider) || '';
    warmExtensionSession(sessionId, projectId, warmupProvider, warmupModel, username, userId);
  }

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
