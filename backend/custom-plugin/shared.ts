// custom-plugin/shared.ts
// Shared utilities for custom-plugin tools.

import { getCruxDataDir } from '../utils/cruxDataDir.js';

export function getCruxDir(): string {
  return getCruxDataDir();
}

export function extractErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error';
}
