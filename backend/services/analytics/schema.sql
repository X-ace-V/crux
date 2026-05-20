-- backend/services/analytics/schema.sql
-- Schema for the analytics database (separate Neon project from the main Crux DB).
-- Applied automatically by initAnalytics() on backend startup via CREATE TABLE IF NOT EXISTS.
-- Additive-only changes — drop columns manually in Neon's SQL editor if needed.

-- ── events ────────────────────────────────────────────────────────────────
-- Every notable thing that happens. The single source of truth for all analytics.
CREATE TABLE IF NOT EXISTS events (
  id          BIGSERIAL PRIMARY KEY,
  ts          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  type        TEXT NOT NULL,                   -- e.g. 'user.signed_in', 'chat.sent'
  level       TEXT NOT NULL DEFAULT 'info',    -- 'info' | 'warn' | 'error'
  user_id     TEXT,                            -- opaque user UUID, nullable
  session_id  TEXT,                            -- opaque session ID, nullable
  request_id  TEXT,                            -- correlation across logs
  payload     JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS events_ts_idx       ON events (ts DESC);
CREATE INDEX IF NOT EXISTS events_type_ts_idx  ON events (type, ts DESC);
CREATE INDEX IF NOT EXISTS events_user_ts_idx  ON events (user_id, ts DESC) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS events_level_ts_idx ON events (level, ts DESC) WHERE level <> 'info';

-- ── errors ────────────────────────────────────────────────────────────────
-- Deduped error tracker. One row per fingerprint; count increments on repeats.
CREATE TABLE IF NOT EXISTS errors (
  fingerprint     TEXT PRIMARY KEY,            -- hash(message + first stack frames)
  message         TEXT NOT NULL,
  stack           TEXT,
  route           TEXT,                        -- HTTP route or operation name
  first_seen      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  count           INTEGER NOT NULL DEFAULT 1,
  affected_users  INTEGER NOT NULL DEFAULT 0,
  resolved        BOOLEAN NOT NULL DEFAULT FALSE,
  resolved_at     TIMESTAMPTZ,
  metadata        JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS errors_last_seen_idx  ON errors (last_seen DESC);
CREATE INDEX IF NOT EXISTS errors_unresolved_idx ON errors (resolved, last_seen DESC) WHERE resolved = FALSE;

-- Distinct users affected by each grouped error. We keep this separate from
-- `errors.count` because one user can trigger the same error many times.
CREATE TABLE IF NOT EXISTS error_users (
  fingerprint TEXT NOT NULL REFERENCES errors(fingerprint) ON DELETE CASCADE,
  user_id     TEXT NOT NULL,
  first_seen  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  count       INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (fingerprint, user_id)
);

CREATE INDEX IF NOT EXISTS error_users_user_idx ON error_users (user_id);

-- ── http_requests ─────────────────────────────────────────────────────────
-- Sampled HTTP requests for performance + endpoint analytics.
-- Sampling rules (enforced at write time):
--   - 100% of 4xx/5xx kept
--   - 10% of 2xx/3xx kept
CREATE TABLE IF NOT EXISTS http_requests (
  id          BIGSERIAL PRIMARY KEY,
  ts          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  method      TEXT NOT NULL,
  path        TEXT NOT NULL,
  status      INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL,
  user_id     TEXT,
  request_id  TEXT
);

CREATE INDEX IF NOT EXISTS http_ts_idx       ON http_requests (ts DESC);
CREATE INDEX IF NOT EXISTS http_path_ts_idx  ON http_requests (path, ts DESC);
CREATE INDEX IF NOT EXISTS http_status_idx   ON http_requests (status, ts DESC) WHERE status >= 400;

-- ── metrics_daily ─────────────────────────────────────────────────────────
-- Pre-aggregated daily metrics for fast dashboard loads.
-- Rebuilt nightly by the daily aggregation cron.
CREATE TABLE IF NOT EXISTS metrics_daily (
  date              DATE PRIMARY KEY,
  dau               INTEGER NOT NULL DEFAULT 0,
  new_users         INTEGER NOT NULL DEFAULT 0,
  total_messages    INTEGER NOT NULL DEFAULT 0,
  total_tokens_in   BIGINT  NOT NULL DEFAULT 0,
  total_tokens_out  BIGINT  NOT NULL DEFAULT 0,
  total_cost_usd    NUMERIC(12, 6) NOT NULL DEFAULT 0,
  total_errors      INTEGER NOT NULL DEFAULT 0,
  total_requests    INTEGER NOT NULL DEFAULT 0,
  computed_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── admins ────────────────────────────────────────────────────────────────
-- Single-admin auth for the analytics dashboard. Single row enforced by the
-- id = 1 CHECK constraint. Password is bcrypt-hashed; set/reset via the
-- `npm run admin:set-password` CLI which connects to this DB directly.
CREATE TABLE IF NOT EXISTS admins (
  id            INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  password_hash TEXT NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
