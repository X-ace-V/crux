// services/storage/uploadedImages.ts
// Persistent metadata for uploaded images, so /api/upload/image/:id survives a restart.
import Database from 'better-sqlite3';
import { getUserPaths } from '../../config.js';
import { ensureParentDir } from './storage.js';

const databaseByUsername = new Map<string, Database.Database>();

function getUserDatabase(username: string): Database.Database {
  let database = databaseByUsername.get(username);
  if (database) return database;
  const sqlitePath = getUserPaths(username).sqlitePath;
  ensureParentDir(sqlitePath);
  database = new Database(sqlitePath);
  database.pragma('journal_mode = WAL');
  database.exec(`
    CREATE TABLE IF NOT EXISTS uploaded_images (
      id TEXT PRIMARY KEY,
      filename TEXT NOT NULL,
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      path TEXT NOT NULL,
      size INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
  `);
  databaseByUsername.set(username, database);
  return database;
}

export interface StoredUploadedImage {
  id: string;
  filename: string;
  originalName: string;
  mimeType: string;
  path: string;
  size: number;
  createdAt: string;
}

export function saveUploadedImage(username: string, uploadedImage: StoredUploadedImage): void {
  const database = getUserDatabase(username);
  database.prepare(`
    INSERT INTO uploaded_images (id, filename, original_name, mime_type, path, size, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      path = excluded.path,
      size = excluded.size
  `).run(
    uploadedImage.id,
    uploadedImage.filename,
    uploadedImage.originalName,
    uploadedImage.mimeType,
    uploadedImage.path,
    uploadedImage.size,
    uploadedImage.createdAt,
  );
}

export function getUploadedImageFromDb(username: string, id: string): StoredUploadedImage | null {
  const database = getUserDatabase(username);
  const row = database.prepare('SELECT * FROM uploaded_images WHERE id = ?').get(id) as any;
  if (!row) return null;
  return {
    id: row.id,
    filename: row.filename,
    originalName: row.original_name,
    mimeType: row.mime_type,
    path: row.path,
    size: row.size,
    createdAt: row.created_at,
  };
}
