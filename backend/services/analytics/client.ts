// services/analytics/client.ts
// Connection to the analytics database (separate Neon project from the main Crux DB).
// Uses @neondatabase/serverless (HTTP-based, lightweight, already a dependency).
// No Prisma — schema is managed by schema.sql + CREATE TABLE IF NOT EXISTS on startup.

import { neon, type NeonQueryFunction } from '@neondatabase/serverless';
import fs from 'fs';
import path from 'path';
import { createLogger } from '../../utils/logger.js';
import { PROJECT_ROOT, ANALYTICS_DATABASE_URL } from '../../config/env.js';

const log = createLogger('ANALYTICS');

let sqlClient: NeonQueryFunction<false, false> | null = null;
let initialized = false;

/**
 * Returns the analytics SQL client. Lazily initialized — first call sets up the connection
 * and runs schema.sql to ensure tables exist. Subsequent calls reuse the same client.
 *
 * Returns null if ANALYTICS_DATABASE_URL is not set (graceful degradation — backend
 * still runs, analytics writes become no-ops).
 */
export const getAnalyticsClient = (): NeonQueryFunction<false, false> | null => {
  if (sqlClient) return sqlClient;

  const url = ANALYTICS_DATABASE_URL;
  if (!url) return null;

  sqlClient = neon(url);
  return sqlClient;
};

/**
 * Runs schema.sql against the analytics DB to ensure all tables and indexes exist.
 * Idempotent — uses CREATE TABLE IF NOT EXISTS / CREATE INDEX IF NOT EXISTS.
 * Called once on backend startup. Safe to call multiple times.
 */
export const initAnalytics = async (): Promise<void> => {
  if (initialized) return;

  const sql = getAnalyticsClient();
  if (!sql) {
    log.warn('ANALYTICS_DATABASE_URL not set - analytics disabled (writes will be no-ops)');
    return;
  }

  try {
    // schema.sql lives in source (backend/services/analytics/schema.sql), not in dist/.
    // PROJECT_ROOT points to backend/ in both dev and prod, so this resolves correctly
    // whether we're running tsx (source) or node dist/server.js (compiled).
    const schemaPath = path.resolve(PROJECT_ROOT, 'services', 'analytics', 'schema.sql');
    const schemaSql = fs.readFileSync(schemaPath, 'utf-8');

    // Strip line comments first, then split on semicolons.
    // The Neon serverless driver only supports ONE statement per call, and only via
    // tagged-template OR sql.query() — never sql(rawString). So we split the file
    // into individual statements and run each through sql.query().
    const statements = schemaSql
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))  // drop SQL line comments
      .join('\n')
      .split(';')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    for (const statement of statements) {
      await sql.query(statement);
    }

    initialized = true;
    log.info('Analytics database initialized');
  } catch (err) {
    log.error('Failed to initialize analytics database:', (err as Error)?.message || err);
    // Don't throw — analytics failure must not crash the server
  }
};

/** True if analytics is connected and ready to receive writes. */
export const isAnalyticsReady = (): boolean => initialized && sqlClient !== null;
