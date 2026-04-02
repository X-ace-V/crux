// utils/errors/classifier.ts
// Simple lookup-based classifier. Each domain registers its own codes.
// No regex, no if/else ladders — just a flat map merge.

import type { ClassifiedError, ErrorEntry } from './types';
import { authErrors } from './authErrors';
import { rateLimitErrors } from './rateLimitErrors';
import { providerErrors } from './providerErrors';
import { sessionErrors } from './sessionErrors';
import { networkErrors } from './networkErrors';
import { mcpErrors } from './mcpErrors';
import { validationErrors } from './validationErrors';
import { httpErrors } from './httpErrors';

// Merge all domain error maps into one lookup table
const ERROR_MAP: Record<string, ErrorEntry> = {
  ...authErrors,
  ...rateLimitErrors,
  ...providerErrors,
  ...sessionErrors,
  ...networkErrors,
  ...mcpErrors,
  ...validationErrors,
  ...httpErrors,
};

/**
 * Classify an error code (or raw string) into a human-readable error.
 * Fast O(1) lookup — no regex, no parsing.
 */
export const classifyError = (rawOrCode: string): ClassifiedError => {
  if (!rawOrCode) {
    return { title: 'Error', message: 'Something went wrong.', severity: 'error', raw: '' };
  }

  const entry = ERROR_MAP[rawOrCode];
  if (entry) {
    return { ...entry, raw: rawOrCode };
  }

  // Unknown code — show truncated raw message
  return {
    title: 'Error',
    message: rawOrCode.length > 150 ? rawOrCode.slice(0, 147) + '...' : rawOrCode,
    severity: 'error',
    raw: rawOrCode,
  };
};
