// services/projectRegistry.ts
// Tracks all project folders the user has ever connected

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.join(__dirname, '..', 'data');
const REGISTERED_PROJECTS_FILE = path.join(DATA_DIR, 'registered-projects.json');

export interface RegisteredProject {
  path: string;
  name: string;
  lastConnectedAt: string;
}

interface RegisteredProjectsData {
  projects: RegisteredProject[];
}

const ensureDataDir = (): void => {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
};

const loadRegistry = (): RegisteredProjectsData => {
  ensureDataDir();
  if (!fs.existsSync(REGISTERED_PROJECTS_FILE)) {
    return { projects: [] };
  }
  try {
    const data = fs.readFileSync(REGISTERED_PROJECTS_FILE, 'utf-8');
    return JSON.parse(data);
  } catch (err) {
    console.error('[ProjectRegistry] Failed to load registry:', err);
    return { projects: [] };
  }
};

const saveRegistry = (data: RegisteredProjectsData): void => {
  ensureDataDir();
  try {
    fs.writeFileSync(REGISTERED_PROJECTS_FILE, JSON.stringify(data, null, 2));
  } catch (err) {
    console.error('[ProjectRegistry] Failed to save registry:', err);
  }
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
