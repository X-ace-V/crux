// services/analytics/adminStore.ts
// Read/write helpers for the single-row `admins` table in the analytics DB.
// The password hash never leaves the analytics DB — admin auth is gated entirely
// here, separate from the main user database.

import { getAnalyticsClient } from './client.js';

export const getAdminPasswordHash = async (): Promise<string | null> => {
  const sql = getAnalyticsClient();
  if (!sql) return null;
  const rows = await sql`SELECT password_hash FROM admins WHERE id = 1` as Array<{ password_hash: string }>;
  return rows[0]?.password_hash ?? null;
};

export const upsertAdminPasswordHash = async (passwordHash: string): Promise<void> => {
  const sql = getAnalyticsClient();
  if (!sql) {
    throw new Error('ANALYTICS_DATABASE_URL is not set — cannot write admin password');
  }
  await sql`
    INSERT INTO admins (id, password_hash, updated_at)
    VALUES (1, ${passwordHash}, NOW())
    ON CONFLICT (id) DO UPDATE
    SET password_hash = EXCLUDED.password_hash,
        updated_at = NOW()
  `;
};
