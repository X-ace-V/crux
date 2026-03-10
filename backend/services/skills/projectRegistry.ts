// services/projectRegistry.ts
// Tracks all project folders the user has ever connected

import fs from 'fs';
import path from 'path';
import { REGISTERED_PROJECTS_PATH } from '../../config.js';
import { safeReadJSON, safeWriteJSON } from '../storage/storage.js';

export interface RegisteredProject {
  path: string;
  name: string;
  lastConnectedAt: string;
}

interface RegisteredProjectsData {
  projects: RegisteredProject[];
}

const loadRegistry = (): RegisteredProjectsData => {
  return safeReadJSON<RegisteredProjectsData>(REGISTERED_PROJECTS_PATH, { projects: [] });
};

const saveRegistry = (data: RegisteredProjectsData): void => {
  safeWriteJSON(REGISTERED_PROJECTS_PATH, data);
};

/**
 * Register or update a project folder entry (upsert by path).
 * Called every time POST /api/init is called with a folderPath.
 */
export const registerProject = (folderPath: string): RegisteredProject => {
  const data = loadRegistry();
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

  saveRegistry(data);
  console.log(`[ProjectRegistry] Registered project: ${name} (${normalized})`);
  return existing || data.projects[data.projects.length - 1];
};

/**
 * Get all registered projects sorted by lastConnectedAt desc.
 */
export const getRegisteredProjects = (): RegisteredProject[] => {
  const data = loadRegistry();
  return data.projects.sort(
    (a, b) => new Date(b.lastConnectedAt).getTime() - new Date(a.lastConnectedAt).getTime()
  );
};

/**
 * Remove a project from the registry.
 */
export const removeProject = (folderPath: string): boolean => {
  const data = loadRegistry();
  const normalized = folderPath.replaceAll('\\', '/');
  const index = data.projects.findIndex((p) => p.path === normalized);
  if (index === -1) return false;

  data.projects.splice(index, 1);
  saveRegistry(data);
  console.log(`[ProjectRegistry] Removed project: ${normalized}`);
  return true;
};
