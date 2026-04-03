// types/skills.ts
// Shared type definitions for the skills and project registry layer

export interface Skill {
  name: string;
  description: string;
  content: string;
  isCustom?: boolean;
}

export interface RegisteredProject {
  path: string;
  name: string;
  lastConnectedAt: string;
}

export interface CustomSkillConfig {
  id: string;
  name: string;
  description: string;
  scope: 'global' | 'project';
  projects: string[];
  hasScripts: boolean;
  addedAt: string;
}
