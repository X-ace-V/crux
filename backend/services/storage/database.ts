// services/database.ts — SQLite backend (better-sqlite3)
import { AsyncLocalStorage } from 'node:async_hooks';
import Database from 'better-sqlite3';
import { getUserPaths } from '../../config.js';
import { ensureParentDir } from './storage.js';
import { createLogger } from '../../utils/logger.js';
import type {
  ToolCall,
  FileDiff,
  Message,
  ChatSession,
  StoredReasoningPart,
  StoredTextPart,
  StoredToolCallPart,
  StoredFileDiffPart,
  StoredMessagePart,
  TelegramLink,
  DiscordLink,
} from '../../types/storage.js';

export type {
  ToolCall,
  FileDiff,
  Message,
  ChatSession,
  StoredReasoningPart,
  StoredTextPart,
  StoredToolCallPart,
  StoredFileDiffPart,
  StoredMessagePart,
  TelegramLink,
  DiscordLink,
};

const log = createLogger('DATABASE');

// ── Per-User SQLite Connection Pool ──

interface PreparedStatements {
  insertSession: Database.Statement;
  getSession: Database.Statement;
  getAllSessions: Database.Statement;
  updateSessionTitle: Database.Statement;
  addSessionCost: Database.Statement;
  deleteSession: Database.Statement;
  insertMessage: Database.Statement;
  upsertPart: Database.Statement;
}

interface UserDbConnection {
  db: Database.Database;
  stmts: PreparedStatements;
  // Reference count: while > 0, closeDatabase() is a no-op. Used to keep
  // connections alive through long-running background jobs (facts backfill,
  // summary sweeper) so an unrelated startup cleanup pass can't rip the
  // connection out mid-loop.
  pinCount: number;
}

const connections = new Map<string, UserDbConnection>();

// Per-request DB context. Each Fastify request (or channel handler) runs inside
// its own AsyncLocalStorage scope, so two concurrent users can never see each
// other's connection — there is no global "active user" to clobber.
const dbContext = new AsyncLocalStorage<string>();

const active = (): UserDbConnection => {
  const username = dbContext.getStore();
  if (!username) throw new Error('No active database - wrap your call in runWithUserDb() or use the Fastify hook');
  const connection = connections.get(username);
  if (!connection) throw new Error(`Database not initialized for: ${username}`);
  return connection;
};

/**
 * Public escape hatch for services that need raw SQL access to the active
 * user's DB (e.g. live-assist sessionStore writes its own custom queries
 * rather than bloating this file with a dozen one-off prepared statements).
 * Caller MUST already be inside a runWithUserDb / Fastify hook scope.
 */
export const getActiveUserDb = (): Database.Database => active().db;

/**
 * The username (slug) of the DB context currently bound on this async chain, or
 * undefined if none. Non-throwing companion to `active()` — lets callers reuse
 * the already-resolved slug (e.g. for per-user file paths) WITHOUT a Neon
 * round-trip via resolveUserSlug(), which the packaged desktop backend can't make.
 */
export const getActiveUsername = (): string | undefined => dbContext.getStore();

/**
 * Run `fn` inside a DB context bound to `username`. Ensures the connection
 * exists, then enters an AsyncLocalStorage scope so all subsequent `active()`
 * calls inside `fn` (including across awaits) resolve to this user's database.
 *
 * Use this for any code that touches the DB OUTSIDE a Fastify request —
 * channel adapters (Telegram/Discord), background jobs, startup catch-up, etc.
 */
export const runWithUserDb = async <T>(
  username: string,
  fn: () => Promise<T> | T,
): Promise<T> => {
  await initDatabase(username);
  return dbContext.run(username, fn);
};

/**
 * Enter a DB context for the rest of the current async chain WITHOUT a callback.
 *
 * WARNING: `enterWith` only affects the CURRENT async resource. If you call
 * this from inside an `async` function, the store will NOT propagate back to
 * the caller after the function returns. For Fastify hooks, use
 * `runDbContextSync(username, done)` from a callback-style hook instead.
 *
 * Caller MUST have already awaited `initDatabase(username)`.
 */
export const enterUserDbContext = (username: string): void => {
  dbContext.enterWith(username);
};

/**
 * Synchronously enter a DB context and invoke `next`. Designed for Fastify
 * callback-style hooks: passing the hook's `done` callback as `next` causes
 * the rest of the request lifecycle (subsequent hooks + the route handler) to
 * run inside the AsyncLocalStorage scope, because Fastify's continuation chain
 * inherits the async context active when `done` is called.
 *
 * Caller MUST have already awaited `initDatabase(username)`.
 */
export const runDbContextSync = (username: string, next: () => void): void => {
  dbContext.run(username, next);
};

const createTablesOn = (database: Database.Database) => {
  database.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      title TEXT,
      mode TEXT NOT NULL DEFAULT 'sandbox',
      folder_path TEXT,
      sandbox_path TEXT,
      opencode_session_id TEXT,
      opencode_project_id TEXT,
      origin_channel TEXT,
      runtime TEXT NOT NULL DEFAULT 'local',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      cost REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS messages (
      session_id TEXT NOT NULL,
      id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT,
      images TEXT,
      final_text TEXT,
      final_reasoning TEXT,
      timestamp TEXT NOT NULL,
      PRIMARY KEY (session_id, id),
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS message_parts (
      session_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      id TEXT NOT NULL,
      type TEXT NOT NULL,
      data TEXT NOT NULL,
      part_order INTEGER NOT NULL DEFAULT 0,
      timestamp INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (session_id, message_id, id),
      FOREIGN KEY (session_id, message_id) REFERENCES messages(session_id, id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id);
    CREATE INDEX IF NOT EXISTS idx_message_parts_message ON message_parts(session_id, message_id);

    -- ── Memory layer: per-session gists + tags + FTS5 over gists ──
    -- IMPORTANT: Memory tables are INDEPENDENT of session lifecycle. Deleting a
    -- conversation (sessions row) must NOT cascade-delete the memory derived from
    -- it. Memory is only deleted through /api/memory endpoints or the 30-day TTL.
    -- This matches ChatGPT/Anthropic's model where memories persist even after
    -- the source conversation is deleted.
    CREATE TABLE IF NOT EXISTS session_gists (
      session_id TEXT PRIMARY KEY,
      title TEXT,
      gist_md TEXT NOT NULL,
      folder_path TEXT,
      channel TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS session_tags (
      session_id TEXT NOT NULL,
      tag TEXT NOT NULL,
      PRIMARY KEY (session_id, tag)
    );
    CREATE INDEX IF NOT EXISTS idx_session_tags_tag ON session_tags(tag);

    -- External-content FTS5 so gists_fts stays in sync without duplicating storage.
    -- Triggers below propagate inserts/updates/deletes; rebuild via 'INSERT INTO
    -- session_gists_fts(session_gists_fts) VALUES("rebuild")' if the index drifts.
    CREATE VIRTUAL TABLE IF NOT EXISTS session_gists_fts USING fts5(
      title, gist_md,
      content='session_gists',
      content_rowid='rowid',
      tokenize='porter unicode61'
    );

    CREATE TRIGGER IF NOT EXISTS session_gists_ai AFTER INSERT ON session_gists BEGIN
      INSERT INTO session_gists_fts(rowid, title, gist_md) VALUES (new.rowid, new.title, new.gist_md);
    END;
    CREATE TRIGGER IF NOT EXISTS session_gists_ad AFTER DELETE ON session_gists BEGIN
      INSERT INTO session_gists_fts(session_gists_fts, rowid, title, gist_md) VALUES('delete', old.rowid, old.title, old.gist_md);
    END;
    CREATE TRIGGER IF NOT EXISTS session_gists_au AFTER UPDATE ON session_gists BEGIN
      INSERT INTO session_gists_fts(session_gists_fts, rowid, title, gist_md) VALUES('delete', old.rowid, old.title, old.gist_md);
      INSERT INTO session_gists_fts(rowid, title, gist_md) VALUES (new.rowid, new.title, new.gist_md);
    END;

    -- ── Embeddings: per-gist vector stored as raw f32 BLOB ──
    -- Model name is pinned per row so a provider switch doesn't silently mix
    -- incompatible vector spaces; hybrid search skips rows with a model mismatch.
    -- No FK CASCADE - memory lifecycle is independent of session lifecycle.
    CREATE TABLE IF NOT EXISTS gist_embeddings (
      session_id TEXT PRIMARY KEY,
      vector BLOB NOT NULL,
      model TEXT NOT NULL,
      dimensions INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );

    -- ── Personalization: atomic facts about the user ──
    -- Replaces the old markdown-profile pipeline. Each row is one discrete
    -- fact (name, relationship, preference, workstyle rule, life event, etc.)
    -- with its own embedding for on-demand semantic retrieval at chat time.
    -- Rows are never hard-deleted for audit: superseded/contradicted/user_deleted
    -- stay in the table with status != 'active'. Retrieval always filters on
    -- status = 'active'.
    CREATE TABLE IF NOT EXISTS user_facts (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      fact_key TEXT NOT NULL,
      value TEXT NOT NULL,
      confidence REAL NOT NULL DEFAULT 0.7,
      sensitivity TEXT NOT NULL DEFAULT 'normal',
      status TEXT NOT NULL DEFAULT 'active',
      source_session TEXT,
      first_seen TEXT NOT NULL,
      last_confirmed TEXT NOT NULL,
      embedding BLOB,
      embedding_model TEXT,
      embedding_dimensions INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_user_facts_active_cat ON user_facts(status, category);
    CREATE INDEX IF NOT EXISTS idx_user_facts_key ON user_facts(category, fact_key, status);
    CREATE INDEX IF NOT EXISTS idx_user_facts_source ON user_facts(source_session);

    -- ── MCP connector state, per-user (replaces hosted Postgres UserMcpConnection) ──
    -- One row per connector the user has authorized. auth_data_enc holds the
    -- AES-GCM-encrypted JSON payload (OAuth tokens, API keys) - encryption key
    -- comes from the per-install ENCRYPTION_KEY (see C17 / lib/encryption.ts).
    -- connector_id is the primary key - one connection per connector per user
    -- DB; reauth replaces the row instead of appending.
    CREATE TABLE IF NOT EXISTS mcp_connections (
      connector_id TEXT PRIMARY KEY,
      connected INTEGER NOT NULL DEFAULT 0,
      connected_at TEXT,
      account_email TEXT,
      auth_data_enc TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    -- ── Channel pairings (local mirror of the hosted channelLink table) ──
    -- One row per (channelType, channelUserId) describing how a Discord/TG/WA
    -- user maps onto this Crux user's local sessions. Lives only on local
    -- because per-user channel state is processed locally now (the bridge
    -- delivers messages here for AI processing). Hosted's Postgres
    -- channelLink stays the master record of WHO is linked; this table is
    -- the per-user processing-side cache.
    CREATE TABLE IF NOT EXISTS channel_pairings (
      channel_type TEXT NOT NULL,
      channel_user_id TEXT NOT NULL,
      display_name TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      session_id TEXT,
      crux_user_id TEXT,
      created_at TEXT NOT NULL,
      last_message_at TEXT NOT NULL,
      PRIMARY KEY (channel_type, channel_user_id)
    );

    -- ── Live Assist: per-session agent personas (overlay-only feature) ──
    -- Isolated from the general sessions table so the persona concept stays
    -- scoped to live-assist. One row per session; deleting the session
    -- cascades (a session without turns is already meaningless, and we drop
    -- it in cleanupEmptyLiveSessions). Persona body is already sanitized at
    -- the REST layer; 3000-char cap is enforced there, not in the schema.
    CREATE TABLE IF NOT EXISTS live_assist_session_personas (
      session_id TEXT PRIMARY KEY,
      persona TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    -- ── Live Assist: user personalization profile ──
    -- Per-user, live-assist-ONLY fact store. The normal agent's user_facts
    -- table is still read (filtered to relevant categories) to seed the
    -- About-the-user block, but writes from live-assist sessions land here
    -- so workstyle / coding / normal-agent contexts stay unpolluted.
    -- Supersede-on-conflict keyed on fact_key; status='active' rows are
    -- what the retrieval merges. Hard deletes are forbidden - the
    -- "forget X" intent writes 'user_deleted' instead.
    CREATE TABLE IF NOT EXISTS live_assist_user_profile (
      id TEXT PRIMARY KEY,
      fact_key TEXT NOT NULL,
      value TEXT NOT NULL,
      confidence REAL NOT NULL DEFAULT 0.7,
      status TEXT NOT NULL DEFAULT 'active',
      first_seen TEXT NOT NULL,
      last_confirmed TEXT NOT NULL,
      source_session TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_live_assist_profile_active ON live_assist_user_profile(status, fact_key);
  `);

  // Migration: add user_id column if missing (for existing databases)
  try {
    database.exec(`ALTER TABLE sessions ADD COLUMN user_id TEXT`);
    log.info('Added user_id column to sessions table');
  } catch {
    // Column already exists — ignore
  }

  // Migration: add status column so assistant messages can be marked as
  // 'interrupted' when the OpenCode server crashes mid-stream. Defaults to
  // 'complete' so every pre-existing row reads cleanly.
  try {
    database.exec(`ALTER TABLE messages ADD COLUMN status TEXT NOT NULL DEFAULT 'complete'`);
    log.info('Added status column to messages table');
  } catch {
    // Column already exists — ignore
  }

  // Migration: add origin_channel so the sidebar can badge sessions that
  // started from a remote channel (telegram/whatsapp/discord). NULL for
  // app-created sessions. Stamped once at creation; never updated.
  try {
    database.exec(`ALTER TABLE sessions ADD COLUMN origin_channel TEXT`);
    log.info('Added origin_channel column to sessions table');
  } catch {
    // Column already exists — ignore
  }

  // Migration: add runtime — where a session executes, 'local' (this device)
  // or 'cloud' (the user's paired VPS). Stamped once at creation; immutable.
  // Existing rows default to 'local'.
  try {
    database.exec(`ALTER TABLE sessions ADD COLUMN runtime TEXT NOT NULL DEFAULT 'local'`);
    log.info('Added runtime column to sessions table');
  } catch {
    // Column already exists — ignore
  }

  // Migration: remember the last provider/model a session used, so resuming it
  // (e.g. /continue from a channel) restores that chat's provider/model instead
  // of falling back to the account default. NULL for sessions that never resolved one.
  try {
    database.exec(`ALTER TABLE sessions ADD COLUMN provider TEXT`);
    log.info('Added provider column to sessions table');
  } catch {
    // Column already exists — ignore
  }
  try {
    database.exec(`ALTER TABLE sessions ADD COLUMN model TEXT`);
    log.info('Added model column to sessions table');
  } catch {
    // Column already exists — ignore
  }
  // Cumulative USD cost for the session — the durable backing for the session-cost
  // meter (survives reload AND backend restart, unlike the in-memory context map).
  try {
    database.exec(`ALTER TABLE sessions ADD COLUMN cost REAL NOT NULL DEFAULT 0`);
    log.info('Added cost column to sessions table');
  } catch {
    // Column already exists — ignore
  }

  // Index on user_id (must come after ALTER in case column was just added)
  database.exec(`CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);`);

  // Migration: remove ON DELETE CASCADE from memory tables.
  // Memory is independent of session lifecycle — deleting a conversation must
  // NOT cascade-delete the memories derived from it. SQLite can't ALTER FK
  // constraints, so we recreate the tables if they have the old schema.
  // Safe because CREATE TABLE IF NOT EXISTS above is a no-op for existing tables.
  migrateMemoryTablesDropCascade(database);
};

const migrateMemoryTablesDropCascade = (database: Database.Database): void => {
  // Check if session_gists has an FK with CASCADE by inspecting the table SQL.
  // If the table was created with our new DDL (no FK), this is a no-op.
  const tableInfo = database.prepare(
    `SELECT sql FROM sqlite_master WHERE type='table' AND name='session_gists'`,
  ).get() as { sql: string } | undefined;

  if (!tableInfo || !tableInfo.sql.includes('ON DELETE CASCADE')) return;

  log.info('Migrating memory tables: removing ON DELETE CASCADE (memory is now independent of sessions)');

  database.exec(`
    -- Temporarily disable FK enforcement during migration
    PRAGMA foreign_keys = OFF;

    -- session_gists: recreate without FK CASCADE
    CREATE TABLE session_gists_new (
      session_id TEXT PRIMARY KEY,
      title TEXT,
      gist_md TEXT NOT NULL,
      folder_path TEXT,
      channel TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    INSERT INTO session_gists_new SELECT * FROM session_gists;
    DROP TABLE session_gists;
    ALTER TABLE session_gists_new RENAME TO session_gists;

    -- session_tags: recreate without FK CASCADE
    CREATE TABLE session_tags_new (
      session_id TEXT NOT NULL,
      tag TEXT NOT NULL,
      PRIMARY KEY (session_id, tag)
    );
    INSERT INTO session_tags_new SELECT * FROM session_tags;
    DROP TABLE session_tags;
    ALTER TABLE session_tags_new RENAME TO session_tags;
    CREATE INDEX IF NOT EXISTS idx_session_tags_tag ON session_tags(tag);

    -- gist_embeddings: recreate without FK CASCADE
    CREATE TABLE gist_embeddings_new (
      session_id TEXT PRIMARY KEY,
      vector BLOB NOT NULL,
      model TEXT NOT NULL,
      dimensions INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
    INSERT INTO gist_embeddings_new SELECT * FROM gist_embeddings;
    DROP TABLE gist_embeddings;
    ALTER TABLE gist_embeddings_new RENAME TO gist_embeddings;

    -- Rebuild FTS5 index since the backing table was recreated
    -- (external-content FTS5 tracks rowids which change on table recreation)
    DROP TRIGGER IF EXISTS session_gists_ai;
    DROP TRIGGER IF EXISTS session_gists_ad;
    DROP TRIGGER IF EXISTS session_gists_au;
    DROP TABLE IF EXISTS session_gists_fts;

    CREATE VIRTUAL TABLE session_gists_fts USING fts5(
      title, gist_md,
      content='session_gists',
      content_rowid='rowid',
      tokenize='porter unicode61'
    );

    CREATE TRIGGER session_gists_ai AFTER INSERT ON session_gists BEGIN
      INSERT INTO session_gists_fts(rowid, title, gist_md) VALUES (new.rowid, new.title, new.gist_md);
    END;
    CREATE TRIGGER session_gists_ad AFTER DELETE ON session_gists BEGIN
      INSERT INTO session_gists_fts(session_gists_fts, rowid, title, gist_md) VALUES('delete', old.rowid, old.title, old.gist_md);
    END;
    CREATE TRIGGER session_gists_au AFTER UPDATE ON session_gists BEGIN
      INSERT INTO session_gists_fts(session_gists_fts, rowid, title, gist_md) VALUES('delete', old.rowid, old.title, old.gist_md);
      INSERT INTO session_gists_fts(rowid, title, gist_md) VALUES (new.rowid, new.title, new.gist_md);
    END;

    -- Rebuild the FTS index from current data
    INSERT INTO session_gists_fts(session_gists_fts) VALUES('rebuild');

    PRAGMA foreign_keys = ON;
  `);

  log.info('Memory tables migration complete - FK CASCADE removed');
};

const prepareStatementsOn = (database: Database.Database): PreparedStatements => ({
  insertSession: database.prepare(`
    INSERT INTO sessions (id, user_id, title, mode, folder_path, sandbox_path, opencode_session_id, opencode_project_id, origin_channel, runtime, created_at, updated_at)
    VALUES (@id, @userId, @title, @mode, @folderPath, @sandboxPath, @opencodeSessionId, @opencodeProjectId, @originChannel, @runtime, @createdAt, @updatedAt)
  `),
  getSession: database.prepare(`SELECT * FROM sessions WHERE id = ?`),
  getAllSessions: database.prepare(`SELECT * FROM sessions ORDER BY created_at DESC`),
  updateSessionTitle: database.prepare(`UPDATE sessions SET title = ?, updated_at = ? WHERE id = ?`),
  addSessionCost: database.prepare(`UPDATE sessions SET cost = cost + ? WHERE id = ?`),
  deleteSession: database.prepare(`DELETE FROM sessions WHERE id = ?`),
  insertMessage: database.prepare(`
    INSERT INTO messages (session_id, id, role, content, images, final_text, final_reasoning, timestamp)
    VALUES (@sessionId, @id, @role, @content, @images, @finalText, @finalReasoning, @timestamp)
  `),
  upsertPart: database.prepare(`
    INSERT INTO message_parts (session_id, message_id, id, type, data, part_order, timestamp)
    VALUES (@sessionId, @messageId, @id, @type, @data, @partOrder, @timestamp)
    ON CONFLICT(session_id, message_id, id) DO UPDATE SET
      data = @data, part_order = @partOrder, timestamp = @timestamp
  `),
});

/**
 * Derive toolCalls and fileDiffs from the parts array.
 */
const enrichMessageFromParts = (message: Message): Message => {
  if (!message.parts || message.parts.length === 0) return message;

  message.toolCalls = message.parts
    .filter((p): p is StoredToolCallPart => p.type === 'tool')
    .map((p) => ({
      id: p.id,
      tool: p.tool,
      status: p.status,
      displayType: p.displayType,
      title: p.title,
      input: p.input,
      output: p.output,
      parsedData: p.parsedData,
      timestamp: p.timestamp,
    }));

  message.fileDiffs = message.parts
    .filter((p): p is StoredFileDiffPart => p.type === 'file_diff')
    .map((p) => ({
      id: p.id,
      path: p.path,
      operation: p.operation,
      summary: p.summary,
      hunks: p.hunks,
      raw: p.raw,
      timestamp: p.timestamp,
    }));

  return message;
};

/** Reconstitute a Message from DB rows + parts rows */
const rowToMessage = (
  row: any,
  partRows: any[]
): Message => {
  const msg: Message = {
    id: row.id,
    role: row.role,
    timestamp: row.timestamp,
  };
  if (row.content) msg.content = row.content;
  if (row.images) msg.images = JSON.parse(row.images);
  if (row.final_text !== null && row.final_text !== undefined) msg.finalText = row.final_text;
  if (row.final_reasoning) msg.finalReasoning = row.final_reasoning;
  if (row.status === 'interrupted') msg.status = 'interrupted';

  if (partRows.length > 0) {
    msg.parts = partRows.map(p => JSON.parse(p.data) as StoredMessagePart);
    // Sort parts by ID (ULID) for chronological order
    msg.parts.sort((a, b) => a.id.localeCompare(b.id));
  } else if (row.role === 'assistant') {
    msg.parts = [];
  }

  return enrichMessageFromParts(msg);
};

/** Load all messages for a session */
const loadMessages = (sessionId: string): Message[] => {
  const { db } = active();
  const msgRows = db.prepare(
    `SELECT * FROM messages WHERE session_id = ? ORDER BY rowid ASC`
  ).all(sessionId);

  if (msgRows.length === 0) return [];

  // Batch-load all parts for this session in one query
  const allParts = db.prepare(
    `SELECT * FROM message_parts WHERE session_id = ? ORDER BY message_id, part_order ASC`
  ).all(sessionId) as any[];

  // Group parts by message_id
  const partsByMsg = new Map<string, any[]>();
  for (const p of allParts) {
    const arr = partsByMsg.get(p.message_id) || [];
    arr.push(p);
    partsByMsg.set(p.message_id, arr);
  }

  return (msgRows as any[]).map(row =>
    rowToMessage(row, partsByMsg.get(row.id) || [])
  );
};

/** Convert a session DB row + messages into ChatSession */
const rowToSession = (row: any, messages: Message[]): ChatSession => ({
  id: row.id,
  userId: row.user_id ?? null,
  title: row.title,
  mode: row.mode,
  folderPath: row.folder_path,
  sandboxPath: row.sandbox_path,
  opencodeSessionId: row.opencode_session_id,
  opencodeProjectId: row.opencode_project_id,
  originChannel: row.origin_channel ?? null,
  runtime: row.runtime ?? 'local',
  provider: row.provider ?? null,
  model: row.model ?? null,
  cost: row.cost ?? 0,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  messages,
});

/**
 * Ensure a per-user SQLite connection exists. Idempotent — safe to call on
 * every request. Does NOT change which DB is "active" for the current code
 * path; that's the job of `runWithUserDb()` / `enterUserDbContext()`.
 *
 * @param username — the user's slug (folder name under Crux/)
 */
export const initDatabase = async (username?: string): Promise<void> => {
  if (!username) {
    throw new Error('[DATABASE] initDatabase requires a username (per-user SQLite)');
  }

  // Already initialized for this user — nothing to do
  if (connections.has(username)) return;

  const sqlitePath = getUserPaths(username).sqlitePath;
  ensureParentDir(sqlitePath);
  const newDb = new Database(sqlitePath);

  // Performance: WAL mode + busy timeout for concurrency
  newDb.pragma('journal_mode = WAL');
  newDb.pragma('busy_timeout = 5000');
  newDb.pragma('foreign_keys = ON');

  createTablesOn(newDb);
  const newStmts = prepareStatementsOn(newDb);

  connections.set(username, { db: newDb, stmts: newStmts, pinCount: 0 });

  // Path contains username — keep at debug to avoid leaking PII to prod logs
  log.debug('SQLite initialized at', sqlitePath);
  log.info('SQLite initialized for user');
};

/**
 * Close and remove a user's database connection.
 * Called on logout and by the startup catch-up cleanup pass. Becomes a no-op
 * when the connection is pinned by a long-running background job — the job
 * unpinning it will trigger the actual close.
 */
export const closeDatabase = (username: string): void => {
  const connection = connections.get(username);
  if (!connection) return;
  if (connection.pinCount > 0) {
    log.debug(`closeDatabase skipped: ${username} pinned (${connection.pinCount})`);
    return;
  }
  try { connection.db.close(); } catch {}
  connections.delete(username);
  // username is PII — drop from message
  log.debug('Closed user database');
};

/**
 * Pin the connection for `username` so closeDatabase() becomes a no-op while
 * the pin count is > 0. Call pinDatabase at the start of any long-running
 * background job and unpinDatabase in a `finally` block. Safe to nest; the
 * actual close runs when the outermost unpin brings the count back to 0 AND
 * someone explicitly calls closeDatabase.
 */
export const pinDatabase = async (username: string): Promise<void> => {
  await initDatabase(username);
  const connection = connections.get(username);
  if (!connection) throw new Error(`pinDatabase: failed to initialize for ${username}`);
  connection.pinCount += 1;
};

export const unpinDatabase = (username: string): void => {
  const connection = connections.get(username);
  if (!connection) return;
  connection.pinCount = Math.max(0, connection.pinCount - 1);
};

/**
 * Run `fn` with the connection pinned for its entire lifetime. Guarantees the
 * DB stays open even if a concurrent cleanup tries to close it. Preferred
 * wrapper for any background job that does multiple DB ops with awaits
 * between them (backfills, sweeps, long transcripts).
 */
export const runWithPinnedUserDb = async <T>(
  username: string,
  fn: () => Promise<T> | T,
): Promise<T> => {
  await pinDatabase(username);
  try {
    return await dbContext.run(username, fn);
  } finally {
    unpinDatabase(username);
  }
};

export const createSession = async (
  id: string,
  mode: 'sandbox' | 'opencode',
  folderPath: string | null = null,
  sandboxPath: string | null = null,
  userId: string | null = null,
  // Remote channel the session was started from (telegram/whatsapp/discord).
  // Stamped once here; never overwritten when the chat is later resumed from a
  // different channel. NULL for sessions created in the app.
  originChannel: 'whatsapp' | 'telegram' | 'discord' | 'email' | null = null,
  // Where this session executes: 'local' (this device) or 'cloud' (paired VPS).
  // Stamped once here; immutable for the life of the session.
  runtime: 'local' | 'cloud' = 'local'
): Promise<ChatSession> => {
  const { stmts } = active();
  const now = new Date().toISOString();
  stmts.insertSession.run({
    id,
    userId,
    title: null,
    mode,
    folderPath,
    sandboxPath,
    opencodeSessionId: null,
    opencodeProjectId: null,
    originChannel,
    runtime,
    createdAt: now,
    updatedAt: now,
  });

  log.debug(`Created session: ${id}`);
  return {
    id, userId, title: null, mode, folderPath, sandboxPath,
    opencodeSessionId: null, opencodeProjectId: null,
    originChannel,
    runtime,
    createdAt: now, updatedAt: now, messages: [],
  };
};

export const getSession = async (id: string): Promise<ChatSession | null> => {
  const { stmts } = active();
  const row = stmts.getSession.get(id) as any;
  if (!row) return null;
  const messages = loadMessages(id);
  return rowToSession(row, messages);
};

// Add a turn's USD cost to the session's cumulative total (durable — survives
// backend restart). Monotonic: only ever increases, never reset by compaction.
export const addSessionCost = async (sessionId: string, amount: number): Promise<void> => {
  if (!amount || amount <= 0) return;
  const { stmts } = active();
  stmts.addSessionCost.run(amount, sessionId);
};

export const getAllSessions = async (): Promise<ChatSession[]> => {
  const { db } = active();
  // Live-assist sessions are excluded — they have their own dedicated
  // listing endpoint (/api/live-assist/sessions). Mixing them into the
  // generic getAll would leak them into normal-agent UIs.
  const rows = db.prepare(
    `SELECT * FROM sessions WHERE mode != 'live-assist' ORDER BY created_at DESC`,
  ).all() as any[];
  return rows.map(row => rowToSession(row, []));
};

export const getSessionsPaginated = async (
  limit: number,
  userId: string,
  cursor?: string,
  search?: string
): Promise<{ sessions: (ChatSession & { messageCount: number; firstMessage: string | null })[]; hasMore: boolean }> => {
  const { db } = active();
  const baseSelect = `SELECT s.*,
    (SELECT COUNT(*) FROM messages m WHERE m.session_id = s.id) AS message_count,
    (SELECT m.content FROM messages m WHERE m.session_id = s.id AND m.role = 'user' ORDER BY m.rowid ASC LIMIT 1) AS first_message
    FROM sessions s`;

  // Live-assist sessions live in the same `sessions` table but are managed
  // entirely by the live-assist module — they must NEVER appear in the
  // normal-agent chat history (sidebar, overlay normal-mode search).
  const conditions: string[] = ["s.user_id = ?", "s.mode != 'live-assist'"];
  const params: any[] = [userId];

  if (cursor) {
    conditions.push('s.created_at < ?');
    params.push(cursor);
  }
  if (search) {
    conditions.push('s.title LIKE ?');
    params.push(`%${search}%`);
  }

  const where = ` WHERE ${conditions.join(' AND ')}`;
  params.push(limit + 1);

  const rows = db.prepare(
    `${baseSelect}${where} ORDER BY s.created_at DESC LIMIT ?`
  ).all(...params) as any[];

  const hasMore = rows.length > limit;
  if (hasMore) rows.pop();

  const sessions = rows.map(row => ({
    ...rowToSession(row, []),
    messageCount: row.message_count as number,
    firstMessage: (row.first_message as string) ?? null,
  }));

  return { sessions, hasMore };
};

export const updateSession = async (
  id: string,
  updates: Partial<Pick<ChatSession, 'title' | 'opencodeSessionId' | 'opencodeProjectId' | 'folderPath' | 'mode' | 'sandboxPath' | 'provider' | 'model'>>
): Promise<ChatSession | null> => {
  const { db, stmts } = active();
  const row = stmts.getSession.get(id) as any;
  if (!row) return null;

  const now = new Date().toISOString();
  const setClauses: string[] = ['updated_at = @updatedAt'];
  const params: any = { id, updatedAt: now };

  if (updates.title !== undefined) { setClauses.push('title = @title'); params.title = updates.title; }
  if (updates.opencodeSessionId !== undefined) { setClauses.push('opencode_session_id = @opcSessionId'); params.opcSessionId = updates.opencodeSessionId; }
  if (updates.opencodeProjectId !== undefined) { setClauses.push('opencode_project_id = @opcProjectId'); params.opcProjectId = updates.opencodeProjectId; }
  if (updates.folderPath !== undefined) { setClauses.push('folder_path = @folderPath'); params.folderPath = updates.folderPath; }
  if (updates.mode !== undefined) { setClauses.push('mode = @mode'); params.mode = updates.mode; }
  if (updates.sandboxPath !== undefined) { setClauses.push('sandbox_path = @sandboxPath'); params.sandboxPath = updates.sandboxPath; }
  if (updates.provider !== undefined) { setClauses.push('provider = @provider'); params.provider = updates.provider; }
  if (updates.model !== undefined) { setClauses.push('model = @model'); params.model = updates.model; }

  db.prepare(`UPDATE sessions SET ${setClauses.join(', ')} WHERE id = @id`).run(params);

  log.debug(`Updated session: ${id}`);
  const updatedRow = stmts.getSession.get(id) as any;
  return updatedRow ? rowToSession(updatedRow, []) : null;
};

export const deleteSession = async (id: string): Promise<boolean> => {
  const { stmts } = active();
  const result = stmts.deleteSession.run(id);
  if (result.changes === 0) return false;
  log.debug(`Deleted session: ${id}`);
  return true;
};

// Message operations

export const addMessage = async (
  sessionId: string,
  message: Omit<Message, 'timestamp'>
): Promise<Message | null> => {
  const { db, stmts } = active();
  const row = stmts.getSession.get(sessionId) as any;
  if (!row) {
    log.error(`addMessage: Session not found: ${sessionId}`);
    return null;
  }

  const now = new Date().toISOString();
  const fullMessage: Message = { ...message, timestamp: now };
  if (message.role === 'assistant') {
    fullMessage.finalText = fullMessage.finalText || '';
    fullMessage.finalReasoning = fullMessage.finalReasoning || '';
    fullMessage.parts = fullMessage.parts || [];
  }

  stmts.insertMessage.run({
    sessionId,
    id: message.id,
    role: message.role,
    content: message.content || null,
    images: message.images ? JSON.stringify(message.images) : null,
    finalText: fullMessage.finalText || null,
    finalReasoning: fullMessage.finalReasoning || null,
    timestamp: now,
  });

  // Insert parts if provided
  if (fullMessage.parts && fullMessage.parts.length > 0) {
    for (const part of fullMessage.parts) {
      stmts.upsertPart.run({
        sessionId,
        messageId: message.id,
        id: part.id,
        type: part.type,
        data: JSON.stringify(part),
        partOrder: part.order || 0,
        timestamp: part.timestamp || 0,
      });
    }
  }

  db.prepare(`UPDATE sessions SET updated_at = ? WHERE id = ?`).run(now, sessionId);

  log.debug(`Added ${message.role} message: ${message.id}`);
  return fullMessage;
};

export const addMessages = async (
  sessionId: string,
  messages: Omit<Message, 'timestamp'>[]
): Promise<Message[]> => {
  const { db, stmts } = active();
  const row = stmts.getSession.get(sessionId) as any;
  if (!row) {
    log.error(`addMessages: Session not found: ${sessionId}`);
    return [];
  }

  const now = new Date().toISOString();
  const result: Message[] = [];

  const batchInsert = db.transaction(() => {
    for (const message of messages) {
      const fullMessage: Message = { ...message, timestamp: now };
      if (message.role === 'assistant') {
        fullMessage.finalText = fullMessage.finalText || '';
        fullMessage.finalReasoning = fullMessage.finalReasoning || '';
        fullMessage.parts = fullMessage.parts || [];
      }

      stmts.insertMessage.run({
        sessionId,
        id: message.id,
        role: message.role,
        content: message.content || null,
        images: message.images ? JSON.stringify(message.images) : null,
        finalText: fullMessage.finalText || null,
        finalReasoning: fullMessage.finalReasoning || null,
        timestamp: now,
      });

      if (fullMessage.parts && fullMessage.parts.length > 0) {
        for (const part of fullMessage.parts) {
          stmts.upsertPart.run({
            sessionId,
            messageId: message.id,
            id: part.id,
            type: part.type,
            data: JSON.stringify(part),
            partOrder: part.order || 0,
            timestamp: part.timestamp || 0,
          });
        }
      }

      result.push(fullMessage);
    }
    db.prepare(`UPDATE sessions SET updated_at = ? WHERE id = ?`).run(now, sessionId);
  });

  batchInsert();

  log.debug(`Added ${messages.length} messages: [${messages.map(m => m.id).join(', ')}]`);
  return result;
};

export const getMessages = async (sessionId: string): Promise<Message[]> => {
  return loadMessages(sessionId);
};

export const updateAssistantMessage = async (
  sessionId: string,
  messageId: string,
  finalText: string
): Promise<Message | null> => {
  const { db } = active();
  log.debug(`updateAssistantMessage:`, {
    sessionId, messageId, finalTextLength: finalText?.length || 0,
  });

  const result = db.prepare(
    `UPDATE messages SET final_text = ? WHERE session_id = ? AND id = ?`
  ).run(finalText, sessionId, messageId);

  if (result.changes === 0) {
    log.error(`updateAssistantMessage: Message not found: ${messageId}`);
    return null;
  }

  db.prepare(`UPDATE sessions SET updated_at = ? WHERE id = ?`).run(new Date().toISOString(), sessionId);

  log.debug(`Message ${messageId} updated successfully`);
  // Return a minimal message object
  const row = db.prepare(
    `SELECT * FROM messages WHERE session_id = ? AND id = ?`
  ).get(sessionId, messageId) as any;
  if (!row) return null;
  const partRows = db.prepare(
    `SELECT * FROM message_parts WHERE session_id = ? AND message_id = ? ORDER BY part_order ASC`
  ).all(sessionId, messageId) as any[];
  return rowToMessage(row, partRows);
};

export const appendMessagePart = async (
  sessionId: string,
  messageId: string,
  part: StoredMessagePart
): Promise<boolean> => {
  if (!sessionId || !messageId || !part) {
    log.error(`appendMessagePart invalid input:`, { sessionId, messageId, partId: part?.id });
    return false;
  }

  try {
    const { stmts } = active();
    stmts.upsertPart.run({
      sessionId,
      messageId,
      id: part.id,
      type: part.type,
      data: JSON.stringify(part),
      partOrder: part.order || 0,
      timestamp: part.timestamp || 0,
    });

    return true;
  } catch (err) {
    log.warn(`appendMessagePart failed for ${messageId}:`, err);
    return false;
  }
};

export const updateMessageFinals = async (
  sessionId: string,
  messageId: string,
  finalText: string,
  finalReasoning?: string
): Promise<boolean> => {
  const { db } = active();
  const params: any[] = [finalText];
  let sql = `UPDATE messages SET final_text = ?`;
  if (finalReasoning) {
    sql += `, final_reasoning = ?`;
    params.push(finalReasoning);
  }
  sql += ` WHERE session_id = ? AND id = ?`;
  params.push(sessionId, messageId);

  const result = db.prepare(sql).run(...params);
  if (result.changes === 0) return false;

  db.prepare(`UPDATE sessions SET updated_at = ? WHERE id = ?`).run(new Date().toISOString(), sessionId);
  return true;
};

/**
 * Mark the most recent in-flight assistant message for a session as
 * 'interrupted'. "In-flight" = assistant row with no finalText yet. Called
 * from the OpenCode close-handler when the child crashes mid-stream so the
 * chat history shows an explicit crashed bubble instead of a half-rendered
 * ghost that disappears on reload.
 *
 * Returns the message ID that was updated, or null if there was no in-flight
 * message to mark (clean-exit case, or the crash happened between messages).
 */
export const markInFlightAssistantInterrupted = async (
  sessionId: string,
): Promise<string | null> => {
  const { db } = active();
  const row = db.prepare(`
    SELECT id FROM messages
    WHERE session_id = ? AND role = 'assistant'
      AND (final_text IS NULL OR final_text = '')
      AND status = 'complete'
    ORDER BY rowid DESC LIMIT 1
  `).get(sessionId) as { id: string } | undefined;

  if (!row) return null;

  db.prepare(
    `UPDATE messages SET status = 'interrupted' WHERE session_id = ? AND id = ?`
  ).run(sessionId, row.id);
  db.prepare(`UPDATE sessions SET updated_at = ? WHERE id = ?`).run(new Date().toISOString(), sessionId);

  return row.id;
};

export const getLastEmptyAssistantMessageId = async (
  sessionId: string
): Promise<string | null> => {
  const { db } = active();
  // Find last assistant message with empty final_text
  const row = db.prepare(`
    SELECT id FROM messages
    WHERE session_id = ? AND role = 'assistant'
      AND (final_text IS NULL OR final_text = '')
      AND (content IS NULL OR content = '')
    ORDER BY rowid DESC LIMIT 1
  `).get(sessionId) as any;

  if (row) {
    log.debug(`Found last empty assistant: ${row.id}`);
    return row.id;
  }

  log.debug(`No empty assistant message found in session: ${sessionId}`);
  return null;
};

export const getMessageById = async (
  sessionId: string,
  messageId: string
): Promise<Message | null> => {
  const { db } = active();
  const row = db.prepare(
    `SELECT * FROM messages WHERE session_id = ? AND id = ?`
  ).get(sessionId, messageId) as any;
  if (!row) return null;

  const partRows = db.prepare(
    `SELECT * FROM message_parts WHERE session_id = ? AND message_id = ? ORDER BY part_order ASC`
  ).all(sessionId, messageId) as any[];

  return rowToMessage(row, partRows);
};

export const updateLastEmptyAssistantMessage = async (
  sessionId: string,
  finalText: string,
  finalReasoning?: string,
  parts?: StoredMessagePart[]
): Promise<Message | null> => {
  const { db, stmts } = active();
  log.debug(`updateLastEmptyAssistantMessage called:`, {
    sessionId,
    finalTextLength: finalText?.length || 0,
    finalReasoningLength: finalReasoning?.length || 0,
    partsCount: parts?.length || 0,
  });

  // Find the last empty assistant message
  const msgRow = db.prepare(`
    SELECT id FROM messages
    WHERE session_id = ? AND role = 'assistant'
      AND (final_text IS NULL OR final_text = '')
      AND (content IS NULL OR content = '')
    ORDER BY rowid DESC LIMIT 1
  `).get(sessionId) as any;

  if (!msgRow) {
    log.warn(`No empty assistant message found in session: ${sessionId}`);
    return null;
  }

  const messageId = msgRow.id;
  log.debug(`Found empty assistant message: ${messageId}`);

  const doUpdate = db.transaction(() => {
    // Update finals
    const updateParams: any[] = [finalText];
    let updateSql = `UPDATE messages SET final_text = ?, content = NULL`;
    if (finalReasoning) {
      updateSql += `, final_reasoning = ?`;
      updateParams.push(finalReasoning);
    }
    updateSql += ` WHERE session_id = ? AND id = ?`;
    updateParams.push(sessionId, messageId);
    db.prepare(updateSql).run(...updateParams);

    // Upsert parts
    if (parts && parts.length > 0) {
      for (const part of parts) {
        stmts.upsertPart.run({
          sessionId,
          messageId,
          id: part.id,
          type: part.type,
          data: JSON.stringify(part),
          partOrder: part.order || 0,
          timestamp: part.timestamp || 0,
        });
      }
      log.debug(`Merged parts: ${parts.length}`);
    }

    db.prepare(`UPDATE sessions SET updated_at = ? WHERE id = ?`).run(new Date().toISOString(), sessionId);
  });

  doUpdate();

  // Return the updated message
  const row = db.prepare(
    `SELECT * FROM messages WHERE session_id = ? AND id = ?`
  ).get(sessionId, messageId) as any;
  const partRows = db.prepare(
    `SELECT * FROM message_parts WHERE session_id = ? AND message_id = ? ORDER BY part_order ASC`
  ).all(sessionId, messageId) as any[];

  const result = rowToMessage(row, partRows);
  log.debug(`Message saved:`, {
    id: result.id,
    finalTextLength: result.finalText?.length || 0,
    partsCount: result.parts?.length || 0,
  });

  return result;
};

// ── Session Gists / Tags / Memory Search ──

export interface SessionGistRow {
  sessionId: string;
  title: string | null;
  gistMd: string;
  folderPath: string | null;
  channel: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SessionGistSearchHit extends SessionGistRow {
  tags: string[];
  /** BM25 score — lower = more relevant per FTS5 convention */
  rank: number;
}

export const upsertSessionGist = async (gist: {
  sessionId: string;
  title: string | null;
  gistMd: string;
  folderPath?: string | null;
  channel?: string | null;
}): Promise<void> => {
  const { db } = active();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO session_gists (session_id, title, gist_md, folder_path, channel, created_at, updated_at)
    VALUES (@sessionId, @title, @gistMd, @folderPath, @channel, @now, @now)
    ON CONFLICT(session_id) DO UPDATE SET
      title = excluded.title,
      gist_md = excluded.gist_md,
      folder_path = excluded.folder_path,
      channel = excluded.channel,
      updated_at = excluded.updated_at
  `).run({
    sessionId: gist.sessionId,
    title: gist.title,
    gistMd: gist.gistMd,
    folderPath: gist.folderPath ?? null,
    channel: gist.channel ?? null,
    now,
  });
};

export const upsertSessionTags = async (sessionId: string, tags: string[]): Promise<void> => {
  const { db } = active();
  const normalizedTags = Array.from(new Set(
    tags
      .map((tag) => tag.trim().toLowerCase())
      .filter((tag) => tag.length > 0 && tag.length <= 64),
  ));

  const replaceAll = db.transaction((rows: string[]) => {
    db.prepare(`DELETE FROM session_tags WHERE session_id = ?`).run(sessionId);
    if (rows.length === 0) return;
    const insert = db.prepare(`INSERT OR IGNORE INTO session_tags (session_id, tag) VALUES (?, ?)`);
    for (const tag of rows) insert.run(sessionId, tag);
  });

  replaceAll(normalizedTags);
};

export const getSessionGist = async (sessionId: string): Promise<SessionGistRow | null> => {
  const { db } = active();
  const row = db.prepare(`SELECT * FROM session_gists WHERE session_id = ?`).get(sessionId) as any;
  if (!row) return null;
  return {
    sessionId: row.session_id,
    title: row.title,
    gistMd: row.gist_md,
    folderPath: row.folder_path,
    channel: row.channel,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

const SEARCH_TAG_BOOST = 0.5;

// FTS5 match syntax is strict: punctuation and operators (AND/OR/NOT/NEAR) break
// the parser. Split on whitespace, drop anything non-alphanumeric, and OR-join.
const buildFtsMatchExpression = (rawQuery: string): string | null => {
  const tokens = rawQuery
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.replace(/[^a-z0-9_]/g, ''))
    .filter((word) => word.length >= 2);
  if (tokens.length === 0) return null;
  return tokens.map((word) => `${word}*`).join(' OR ');
};

export const searchSessionGists = async (params: {
  query: string;
  limit?: number;
  tagFilter?: string;
}): Promise<SessionGistSearchHit[]> => {
  const { db } = active();
  const limit = Math.max(1, Math.min(params.limit ?? 5, 20));
  const matchExpr = buildFtsMatchExpression(params.query);

  // No keyword tokens survive the sanitizer — fall back to tag-only lookup if a
  // tag was supplied, otherwise return nothing rather than dumping every gist.
  if (!matchExpr) {
    if (!params.tagFilter) return [];
    const rows = db.prepare(`
      SELECT g.*, 0 AS rank
      FROM session_gists g
      JOIN session_tags t ON t.session_id = g.session_id
      WHERE t.tag = ?
      ORDER BY g.updated_at DESC
      LIMIT ?
    `).all(params.tagFilter.toLowerCase(), limit) as any[];
    return rows.map((row) => ({
      sessionId: row.session_id,
      title: row.title,
      gistMd: row.gist_md,
      folderPath: row.folder_path,
      channel: row.channel,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      tags: [params.tagFilter!.toLowerCase()],
      rank: 0,
    }));
  }

  const tagJoin = params.tagFilter
    ? 'JOIN session_tags t ON t.session_id = g.session_id AND t.tag = ?'
    : '';
  const tagParams = params.tagFilter ? [params.tagFilter.toLowerCase()] : [];

  // FTS5 `bm25()` returns lower = better; subtract SEARCH_TAG_BOOST when a gist
  // also matches the optional tag filter so tagged hits win ties.
  const rows = db.prepare(`
    SELECT g.*, bm25(session_gists_fts) AS rank
    FROM session_gists_fts
    JOIN session_gists g ON g.rowid = session_gists_fts.rowid
    ${tagJoin}
    WHERE session_gists_fts MATCH ?
    ORDER BY rank
    LIMIT ?
  `).all(...tagParams, matchExpr, limit) as any[];

  if (rows.length === 0) return [];

  const sessionIds = rows.map((row) => row.session_id);
  const placeholders = sessionIds.map(() => '?').join(',');
  const tagRows = db.prepare(
    `SELECT session_id, tag FROM session_tags WHERE session_id IN (${placeholders})`,
  ).all(...sessionIds) as { session_id: string; tag: string }[];

  const tagsBySession = new Map<string, string[]>();
  for (const { session_id, tag } of tagRows) {
    const existing = tagsBySession.get(session_id) ?? [];
    existing.push(tag);
    tagsBySession.set(session_id, existing);
  }

  return rows.map((row) => ({
    sessionId: row.session_id,
    title: row.title,
    gistMd: row.gist_md,
    folderPath: row.folder_path,
    channel: row.channel,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    tags: tagsBySession.get(row.session_id) ?? [],
    rank: (row.rank as number) - (params.tagFilter ? SEARCH_TAG_BOOST : 0),
  }));
};

// ── Gist Embeddings ──

export interface GistEmbeddingRow {
  sessionId: string;
  vector: Buffer;
  model: string;
  dimensions: number;
  createdAt: string;
}

export const upsertGistEmbedding = async (params: {
  sessionId: string;
  vector: Float32Array;
  model: string;
  dimensions: number;
}): Promise<void> => {
  const { db } = active();
  const now = new Date().toISOString();
  const vectorBlob = Buffer.from(params.vector.buffer);
  db.prepare(`
    INSERT INTO gist_embeddings (session_id, vector, model, dimensions, created_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(session_id) DO UPDATE SET
      vector = excluded.vector,
      model = excluded.model,
      dimensions = excluded.dimensions,
      created_at = excluded.created_at
  `).run(params.sessionId, vectorBlob, params.model, params.dimensions, now);
};

/**
 * Load all embeddings that match the given model. Used for brute-force cosine
 * search — fine for <100K rows per user. Skips rows with a different model
 * so we never compare vectors from different embedding spaces.
 */
export const getAllGistEmbeddings = async (model: string): Promise<{
  sessionId: string;
  vector: Float32Array;
}[]> => {
  const { db } = active();
  const rows = db.prepare(
    `SELECT session_id, vector, dimensions FROM gist_embeddings WHERE model = ?`,
  ).all(model) as { session_id: string; vector: Buffer; dimensions: number }[];

  return rows.map((row) => ({
    sessionId: row.session_id,
    vector: new Float32Array(row.vector.buffer, row.vector.byteOffset, row.dimensions),
  }));
};

// ── Memory Forget Operations ──

export const deleteSessionGist = async (sessionId: string): Promise<boolean> => {
  const { db } = active();
  const result = db.prepare(`DELETE FROM session_gists WHERE session_id = ?`).run(sessionId);
  return result.changes > 0;
};

export const deleteSessionTags = async (sessionId: string): Promise<void> => {
  const { db } = active();
  db.prepare(`DELETE FROM session_tags WHERE session_id = ?`).run(sessionId);
};

export const deleteGistEmbedding = async (sessionId: string): Promise<void> => {
  const { db } = active();
  db.prepare(`DELETE FROM gist_embeddings WHERE session_id = ?`).run(sessionId);
};

export const getSessionIdsByTag = async (tag: string): Promise<string[]> => {
  const { db } = active();
  const rows = db.prepare(
    `SELECT DISTINCT session_id FROM session_tags WHERE tag = ?`,
  ).all(tag) as { session_id: string }[];
  return rows.map((row) => row.session_id);
};

export const getAllUserTags = async (): Promise<{ tag: string; count: number }[]> => {
  const { db } = active();
  const rows = db.prepare(
    `SELECT tag, COUNT(*) AS count FROM session_tags GROUP BY tag ORDER BY count DESC`,
  ).all() as { tag: string; count: number }[];
  return rows;
};

export const deleteAllGists = async (): Promise<number> => {
  const { db } = active();
  const result = db.prepare(`DELETE FROM session_gists`).run();
  return result.changes;
};

export const deleteAllTags = async (): Promise<void> => {
  const { db } = active();
  db.prepare(`DELETE FROM session_tags`).run();
};

export const deleteAllEmbeddings = async (): Promise<void> => {
  const { db } = active();
  db.prepare(`DELETE FROM gist_embeddings`).run();
};

/**
 * Return session IDs whose gists were created within the last `bufferHours`.
 * These are exempt from bulk-forget to prevent accidental loss of very recent work.
 */
export const getRecentGistSessionIds = async (bufferHours: number): Promise<Set<string>> => {
  const { db } = active();
  const cutoff = new Date(Date.now() - bufferHours * 3600 * 1000).toISOString();
  const rows = db.prepare(
    `SELECT session_id FROM session_gists WHERE created_at > ?`,
  ).all(cutoff) as { session_id: string }[];
  return new Set(rows.map((row) => row.session_id));
};

export const deleteGistsExcept = async (exemptIds: Set<string>): Promise<number> => {
  const { db } = active();
  if (exemptIds.size === 0) {
    const result = db.prepare(`DELETE FROM session_gists`).run();
    return result.changes;
  }
  const placeholders = Array.from(exemptIds).map(() => '?').join(',');
  const result = db.prepare(
    `DELETE FROM session_gists WHERE session_id NOT IN (${placeholders})`,
  ).run(...exemptIds);
  return result.changes;
};

export const deleteTagsExcept = async (exemptIds: Set<string>): Promise<void> => {
  const { db } = active();
  if (exemptIds.size === 0) {
    db.prepare(`DELETE FROM session_tags`).run();
    return;
  }
  const placeholders = Array.from(exemptIds).map(() => '?').join(',');
  db.prepare(
    `DELETE FROM session_tags WHERE session_id NOT IN (${placeholders})`,
  ).run(...exemptIds);
};

export const deleteEmbeddingsExcept = async (exemptIds: Set<string>): Promise<void> => {
  const { db } = active();
  if (exemptIds.size === 0) {
    db.prepare(`DELETE FROM gist_embeddings`).run();
    return;
  }
  const placeholders = Array.from(exemptIds).map(() => '?').join(',');
  db.prepare(
    `DELETE FROM gist_embeddings WHERE session_id NOT IN (${placeholders})`,
  ).run(...exemptIds);
};

// ── Memory TTL ──

/**
 * Purge gists, tags, and embeddings older than `ttlDays`. Returns the number
 * of gists deleted. Called by the periodic sweeper to keep the memory store
 * from growing unbounded with stale context.
 */
export const purgeExpiredMemory = async (ttlDays: number): Promise<number> => {
  const { db } = active();
  const cutoff = new Date(Date.now() - ttlDays * 24 * 3600 * 1000).toISOString();

  // Grab expired session IDs first for tag + embedding cleanup
  const expiredRows = db.prepare(
    `SELECT session_id FROM session_gists WHERE created_at < ?`,
  ).all(cutoff) as { session_id: string }[];

  if (expiredRows.length === 0) return 0;

  const expiredIds = expiredRows.map((row) => row.session_id);
  const placeholders = expiredIds.map(() => '?').join(',');

  const deleteOps = db.transaction(() => {
    db.prepare(`DELETE FROM gist_embeddings WHERE session_id IN (${placeholders})`).run(...expiredIds);
    db.prepare(`DELETE FROM session_tags WHERE session_id IN (${placeholders})`).run(...expiredIds);
    const result = db.prepare(`DELETE FROM session_gists WHERE session_id IN (${placeholders})`).run(...expiredIds);
    return result.changes;
  });

  return deleteOps();
};

// ── User Facts (atomic personalization) ──

export type FactCategory =
  | 'identity'
  | 'relationship'
  | 'preference'
  | 'workstyle'
  | 'life_context'
  | 'milestone'
  | 'value_belief'
  | 'assistant_relation';

export type FactStatus = 'active' | 'superseded' | 'contradicted' | 'user_deleted';
export type FactSensitivity = 'normal' | 'sensitive';

export interface UserFactRow {
  id: string;
  category: FactCategory;
  factKey: string;
  value: string;
  confidence: number;
  sensitivity: FactSensitivity;
  status: FactStatus;
  sourceSession: string | null;
  firstSeen: string;
  lastConfirmed: string;
  embedding: Float32Array | null;
  embeddingModel: string | null;
  embeddingDimensions: number | null;
}

interface UserFactDbRow {
  id: string;
  category: string;
  fact_key: string;
  value: string;
  confidence: number;
  sensitivity: string;
  status: string;
  source_session: string | null;
  first_seen: string;
  last_confirmed: string;
  embedding: Buffer | null;
  embedding_model: string | null;
  embedding_dimensions: number | null;
}

const rowToUserFact = (row: UserFactDbRow): UserFactRow => {
  let embedding: Float32Array | null = null;
  if (row.embedding && row.embedding_dimensions) {
    embedding = new Float32Array(
      row.embedding.buffer,
      row.embedding.byteOffset,
      row.embedding_dimensions,
    );
  }
  return {
    id: row.id,
    category: row.category as FactCategory,
    factKey: row.fact_key,
    value: row.value,
    confidence: row.confidence,
    sensitivity: row.sensitivity as FactSensitivity,
    status: row.status as FactStatus,
    sourceSession: row.source_session,
    firstSeen: row.first_seen,
    lastConfirmed: row.last_confirmed,
    embedding,
    embeddingModel: row.embedding_model,
    embeddingDimensions: row.embedding_dimensions,
  };
};

const generateFactId = (): string => {
  // Short unique id — crypto.randomUUID() is overkill for per-user sqlite rows.
  return `fct_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
};

const normalizeFactValue = (value: string): string =>
  value.trim().toLowerCase().replace(/\s+/g, ' ');

export interface UpsertFactInput {
  category: FactCategory;
  factKey: string;
  value: string;
  confidence?: number;
  sensitivity?: FactSensitivity;
  sourceSession?: string | null;
  embedding?: Float32Array | null;
  embeddingModel?: string | null;
  embeddingDimensions?: number | null;
}

export interface UpsertFactResult {
  action: 'inserted' | 'confirmed' | 'superseded';
  factId: string;
}

// Cosine similarity threshold above which a fact is considered a semantic
// restatement of an existing fact (e.g. "prefers concise bullets" vs "likes
// short bullet-point responses") and treated as a confirmation instead of a
// new row. Kept high so genuinely different facts don't get merged.
const SEMANTIC_DEDUP_THRESHOLD = 0.85;

const cosineSim = (a: Float32Array, b: Float32Array): number => {
  if (a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom === 0 ? 0 : dot / denom;
};

/**
 * Insert, confirm, or supersede a fact. Conflict rules (in order):
 *   1. Same (category, fact_key) + same normalized value → bump confidence
 *   2. Same (category, fact_key) + different value → old row becomes
 *      'superseded', insert fresh 'active' row
 *   3. Different fact_key but semantically equivalent to any active fact in
 *      the same category (cosine ≥0.85) → bump confidence on the existing
 *      row, don't insert a near-duplicate
 *   4. Otherwise → insert new active row
 */
export const upsertUserFact = async (input: UpsertFactInput): Promise<UpsertFactResult> => {
  const { db } = active();
  const now = new Date().toISOString();

  const existingRow = db.prepare(
    `SELECT * FROM user_facts WHERE category = ? AND fact_key = ? AND status = 'active' LIMIT 1`,
  ).get(input.category, input.factKey) as UserFactDbRow | undefined;

  const incomingNormalized = normalizeFactValue(input.value);

  if (existingRow) {
    const existingNormalized = normalizeFactValue(existingRow.value);

    if (incomingNormalized === existingNormalized) {
      const nextConfidence = Math.min(
        1,
        Math.max(existingRow.confidence, input.confidence ?? existingRow.confidence) + 0.05,
      );
      db.prepare(
        `UPDATE user_facts SET confidence = ?, last_confirmed = ? WHERE id = ?`,
      ).run(nextConfidence, now, existingRow.id);
      return { action: 'confirmed', factId: existingRow.id };
    }

    db.prepare(
      `UPDATE user_facts SET status = 'superseded', last_confirmed = ? WHERE id = ?`,
    ).run(now, existingRow.id);
  } else if (input.embedding && input.embeddingModel) {
    // Semantic dedup: scan other active facts in the same category and see
    // if any are a near-match to what we're about to insert. This catches
    // cases where the LLM paraphrased the same fact under a different
    // fact_key ("prefs.style" vs "prefs.response_format"). Skipped when
    // we already matched on exact (category, fact_key) above.
    const candidates = db.prepare(
      `SELECT * FROM user_facts
       WHERE category = ? AND status = 'active'
       AND embedding IS NOT NULL AND embedding_model = ?`,
    ).all(input.category, input.embeddingModel) as UserFactDbRow[];

    for (const candidate of candidates) {
      if (!candidate.embedding || !candidate.embedding_dimensions) continue;
      const candidateVec = new Float32Array(
        candidate.embedding.buffer,
        candidate.embedding.byteOffset,
        candidate.embedding_dimensions,
      );
      const score = cosineSim(input.embedding, candidateVec);
      if (score >= SEMANTIC_DEDUP_THRESHOLD) {
        const nextConfidence = Math.min(
          1,
          Math.max(candidate.confidence, input.confidence ?? candidate.confidence) + 0.05,
        );
        db.prepare(
          `UPDATE user_facts SET confidence = ?, last_confirmed = ? WHERE id = ?`,
        ).run(nextConfidence, now, candidate.id);
        return { action: 'confirmed', factId: candidate.id };
      }
    }
  }

  const factId = generateFactId();
  const vectorBlob = input.embedding ? Buffer.from(input.embedding.buffer) : null;

  db.prepare(`
    INSERT INTO user_facts (
      id, category, fact_key, value, confidence, sensitivity, status,
      source_session, first_seen, last_confirmed,
      embedding, embedding_model, embedding_dimensions
    ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)
  `).run(
    factId,
    input.category,
    input.factKey,
    input.value.trim(),
    input.confidence ?? 0.7,
    input.sensitivity ?? 'normal',
    input.sourceSession ?? null,
    now,
    now,
    vectorBlob,
    input.embeddingModel ?? null,
    input.embeddingDimensions ?? null,
  );

  return { action: existingRow ? 'superseded' : 'inserted', factId };
};

/**
 * Fast single-fact lookup by (category, key). Used by the settings profile
 * endpoint to read the four well-known keys without scanning the whole
 * active set. Returns null if no active row exists.
 */
export const getActiveFactByKey = async (
  category: FactCategory,
  factKey: string,
): Promise<UserFactRow | null> => {
  const { db } = active();
  const row = db.prepare(
    `SELECT * FROM user_facts WHERE category = ? AND fact_key = ? AND status = 'active' LIMIT 1`,
  ).get(category, factKey) as UserFactDbRow | undefined;
  return row ? rowToUserFact(row) : null;
};

export const listActiveFacts = async (category?: FactCategory): Promise<UserFactRow[]> => {
  const { db } = active();
  const rows = (category
    ? db.prepare(
        `SELECT * FROM user_facts WHERE status = 'active' AND category = ? ORDER BY confidence DESC, last_confirmed DESC`,
      ).all(category)
    : db.prepare(
        `SELECT * FROM user_facts WHERE status = 'active' ORDER BY category, confidence DESC, last_confirmed DESC`,
      ).all()) as UserFactDbRow[];
  return rows.map(rowToUserFact);
};

/**
 * Load all active facts with embeddings for a given model, for cosine search.
 * Rows without embeddings or with a different model are excluded.
 */
export const getActiveFactsForSemanticSearch = async (
  model: string,
): Promise<UserFactRow[]> => {
  const { db } = active();
  const rows = db.prepare(
    `SELECT * FROM user_facts
     WHERE status = 'active' AND embedding IS NOT NULL AND embedding_model = ?`,
  ).all(model) as UserFactDbRow[];
  return rows.map(rowToUserFact);
};

export const deleteFactsBySession = async (sessionId: string): Promise<number> => {
  const { db } = active();
  const result = db.prepare(`DELETE FROM user_facts WHERE source_session = ?`).run(sessionId);
  return result.changes;
};

export const deleteAllUserFacts = async (): Promise<number> => {
  const { db } = active();
  const result = db.prepare(`DELETE FROM user_facts`).run();
  return result.changes;
};

// Telegram & Discord link functions (backed by hosted Postgres / ChannelLink)
// have been moved to services/storage/channelLinks.ts so this SQLite module
// stays runtime-agnostic. Update imports accordingly:
//   old: from '../services/storage/database.js'
//   new: from '../services/storage/channelLinks.js'

// ── MCP Connection State (per-user, replaces hosted UserMcpConnection) ──

export interface McpConnectionRow {
  connectorId: string;
  connected: boolean;
  connectedAt: string | null;
  accountEmail: string | null;
  authDataEnc: string | null;
  createdAt: string;
  updatedAt: string;
}

const rowToMcpConnection = (row: any): McpConnectionRow => ({
  connectorId: row.connector_id,
  connected: row.connected === 1,
  connectedAt: row.connected_at,
  accountEmail: row.account_email,
  authDataEnc: row.auth_data_enc,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export const getMcpConnection = (connectorId: string): McpConnectionRow | null => {
  const { db } = active();
  const row = db.prepare(`SELECT * FROM mcp_connections WHERE connector_id = ?`).get(connectorId);
  return row ? rowToMcpConnection(row) : null;
};

export const getAllMcpConnections = (): McpConnectionRow[] => {
  const { db } = active();
  const rows = db.prepare(`SELECT * FROM mcp_connections ORDER BY connector_id`).all() as any[];
  return rows.map(rowToMcpConnection);
};

export const upsertMcpConnection = (input: {
  connectorId: string;
  connected: boolean;
  connectedAt?: string | null;
  accountEmail?: string | null;
  authDataEnc?: string | null;
}): void => {
  const { db } = active();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO mcp_connections (
      connector_id, connected, connected_at, account_email, auth_data_enc, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(connector_id) DO UPDATE SET
      connected     = excluded.connected,
      connected_at  = excluded.connected_at,
      account_email = COALESCE(excluded.account_email, mcp_connections.account_email),
      auth_data_enc = COALESCE(excluded.auth_data_enc, mcp_connections.auth_data_enc),
      updated_at    = excluded.updated_at
  `).run(
    input.connectorId,
    input.connected ? 1 : 0,
    input.connectedAt ?? null,
    input.accountEmail ?? null,
    input.authDataEnc ?? null,
    now,
    now,
  );
};

export const deleteMcpConnection = (connectorId: string): boolean => {
  const { db } = active();
  const result = db.prepare(`DELETE FROM mcp_connections WHERE connector_id = ?`).run(connectorId);
  return result.changes > 0;
};

// ── Channel Pairings (local mirror of hosted channelLink table) ──
// Used by channels/pairingStore.ts on the local runtime to track which
// Discord/Telegram/WhatsApp users this Crux user has interacted with, plus
// their currently-bound opencode session. Hosted's Postgres channelLink stays
// the master record of who-is-linked-to-who; this table is the per-user
// processing-side cache the bridge consumer reads/writes.

export interface ChannelPairingRow {
  channelType: string;
  channelUserId: string;
  displayName: string | null;
  status: 'pending' | 'approved' | 'blocked';
  sessionId: string | null;
  cruxUserId: string | null;
  createdAt: string;
  lastMessageAt: string;
}

const rowToChannelPairing = (row: any): ChannelPairingRow => ({
  channelType: row.channel_type,
  channelUserId: row.channel_user_id,
  displayName: row.display_name,
  status: (row.status as ChannelPairingRow['status']) || 'pending',
  sessionId: row.session_id,
  cruxUserId: row.crux_user_id,
  createdAt: row.created_at,
  lastMessageAt: row.last_message_at,
});

export const getChannelPairing = (
  channelType: string,
  channelUserId: string,
): ChannelPairingRow | null => {
  const { db } = active();
  const row = db
    .prepare(`SELECT * FROM channel_pairings WHERE channel_type = ? AND channel_user_id = ?`)
    .get(channelType, channelUserId);
  return row ? rowToChannelPairing(row) : null;
};

export const getChannelPairingBySessionId = (sessionId: string): ChannelPairingRow | null => {
  const { db } = active();
  const row = db
    .prepare(`SELECT * FROM channel_pairings WHERE session_id = ? LIMIT 1`)
    .get(sessionId);
  return row ? rowToChannelPairing(row) : null;
};

export const getAllChannelPairingsForCruxUser = (cruxUserId: string): ChannelPairingRow[] => {
  const { db } = active();
  const rows = db
    .prepare(`SELECT * FROM channel_pairings WHERE crux_user_id = ?`)
    .all(cruxUserId) as any[];
  return rows.map(rowToChannelPairing);
};

export const upsertChannelPairing = (input: {
  channelType: string;
  channelUserId: string;
  displayName?: string | null;
  status: 'pending' | 'approved' | 'blocked';
  cruxUserId?: string | null;
}): ChannelPairingRow => {
  const { db } = active();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO channel_pairings (
      channel_type, channel_user_id, display_name, status, session_id, crux_user_id, created_at, last_message_at
    ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?)
    ON CONFLICT(channel_type, channel_user_id) DO UPDATE SET
      display_name    = COALESCE(excluded.display_name, channel_pairings.display_name),
      status          = excluded.status,
      crux_user_id    = COALESCE(excluded.crux_user_id, channel_pairings.crux_user_id),
      last_message_at = excluded.last_message_at
  `).run(
    input.channelType,
    input.channelUserId,
    input.displayName ?? null,
    input.status,
    input.cruxUserId ?? null,
    now,
    now,
  );
  // Re-read to return the resulting row (so inserted rows expose generated values)
  return getChannelPairing(input.channelType, input.channelUserId)!;
};

export const bindChannelPairingSession = (
  channelType: string,
  channelUserId: string,
  sessionId: string | null,
): boolean => {
  const { db } = active();
  const result = db
    .prepare(`UPDATE channel_pairings SET session_id = ?, last_message_at = ? WHERE channel_type = ? AND channel_user_id = ?`)
    .run(sessionId, new Date().toISOString(), channelType, channelUserId);
  return result.changes > 0;
};
