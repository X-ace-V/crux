// services/projectRegistry.ts
// Tracks all project folders the user has ever connected

import path from 'path';
import { getUserPaths } from '../../config.js';
import { safeReadJSON, safeWriteJSON } from '../storage/storage.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('PROJECTS');

export interface RegisteredProject {
  path: string;
  name: string;
  lastConnectedAt: string;
}

interface RegisteredProjectsData {
  projects: RegisteredProject[];
}

/** Resolve the registry path — per-user (username required) */
const getRegistryPath = (username?: string): string => {
  if (!username) throw new Error('username is required for per-user storage');
  return getUserPaths(username).registeredProjectsPath;
};

const loadRegistry = (userId?: string): RegisteredProjectsData => {
  if (!userId) return { projects: [] };
  return safeReadJSON<RegisteredProjectsData>(getRegistryPath(userId), { projects: [] });
};

const saveRegistry = (data: RegisteredProjectsData, userId?: string): void => {
  safeWriteJSON(getRegistryPath(userId), data);
};

/**
 * Register or update a project folder entry (upsert by path).
 * Called every time POST /api/init is called with a folderPath.
 */
export const registerProject = (folderPath: string, userId?: string): RegisteredProject => {
  const data = loadRegistry(userId);
  const normalized = folderPath.replaceAll('\\', '/');
  const name = path.basename(normalized);
  const now = new Date().toISOString();

  const existing = data.projects.find((p) => p.path === normalized);
  if (existing) {
    existing.lastConnectedAt = now;
    existing.name = name;
  } else {
    data.projects.push({ path: normalized, name, lastConnectedAt: now });
  }

  saveRegistry(data, userId);
  log.info(`Registered project: ${name} (${normalized})`);
  return existing || data.projects[data.projects.length - 1];
};

/**
 * Get all registered projects sorted by lastConnectedAt desc.
 */
export const getRegisteredProjects = (userId?: string): RegisteredProject[] => {
  const data = loadRegistry(userId);
  return data.projects.sort(
    (a, b) => new Date(b.lastConnectedAt).getTime() - new Date(a.lastConnectedAt).getTime()
  );
};

/**
 * Remove a project from the registry.
 */
export const removeProject = (folderPath: string, userId?: string): boolean => {
  const data = loadRegistry(userId);
  const normalized = folderPath.replaceAll('\\', '/');
  const index = data.projects.findIndex((p) => p.path === normalized);
  if (index === -1) return false;

  data.projects.splice(index, 1);
  saveRegistry(data, userId);
  log.info(`Removed project: ${normalized}`);
  return true;
};
