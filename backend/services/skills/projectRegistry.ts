// services/skills/projectRegistry.ts

import path from 'path';
import { getUserPaths } from '../../config.js';
import { safeReadJSON, safeWriteJSON } from '../storage/storage.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('PROJECTS');

import type { RegisteredProject } from '../../types/skills.js';

export type { RegisteredProject };

interface RegisteredProjectsData {
  projects: RegisteredProject[];
}

// ── Helpers ──

const createEmptyRegistry = (): RegisteredProjectsData => ({ projects: [] });

const normalizeProjectPath = (folderPath: string): string => folderPath.replaceAll('\\', '/');

const getRegistryPath = (username?: string): string => {
  if (!username) {
    throw new Error('username is required for per-user storage');
  }

  return getUserPaths(username).registeredProjectsPath;
};

const loadRegistry = (username?: string): RegisteredProjectsData => {
  if (!username) {
    return createEmptyRegistry();
  }

  return safeReadJSON<RegisteredProjectsData>(getRegistryPath(username), createEmptyRegistry());
};

const saveRegistry = (registryData: RegisteredProjectsData, username?: string): void => {
  safeWriteJSON(getRegistryPath(username), registryData);
};

// ── Public API ──

export const registerProject = (folderPath: string, username?: string): RegisteredProject => {
  const registryData = loadRegistry(username);
  const normalizedProjectPath = normalizeProjectPath(folderPath);
  const projectName = path.basename(normalizedProjectPath);
  const connectedAt = new Date().toISOString();

  const existingProject = registryData.projects.find(project => project.path === normalizedProjectPath);

  if (existingProject) {
    existingProject.lastConnectedAt = connectedAt;
    existingProject.name = projectName;
  } else {
    registryData.projects.push({
      path: normalizedProjectPath,
      name: projectName,
      lastConnectedAt: connectedAt,
    });
  }

  saveRegistry(registryData, username);
  log.info(`Registered project: ${projectName} (${normalizedProjectPath})`);

  return existingProject || registryData.projects[registryData.projects.length - 1];
};

export const getRegisteredProjects = (username?: string): RegisteredProject[] => {
  const registryData = loadRegistry(username);

  return registryData.projects.sort(
    (leftProject, rightProject) =>
      new Date(rightProject.lastConnectedAt).getTime() - new Date(leftProject.lastConnectedAt).getTime(),
  );
};

export const removeProject = (folderPath: string, username?: string): boolean => {
  const registryData = loadRegistry(username);
  const normalizedProjectPath = normalizeProjectPath(folderPath);
  const projectIndex = registryData.projects.findIndex(project => project.path === normalizedProjectPath);

  if (projectIndex === -1) {
    return false;
  }

  registryData.projects.splice(projectIndex, 1);
  saveRegistry(registryData, username);
  log.info(`Removed project: ${normalizedProjectPath}`);
  return true;
};
