// config/runtime.ts
// Identifies which deployment role this process is playing:
//
//   'hosted' — the backend running on Render/Railway. Has Postgres, better-auth,
//              channel adapters, analytics writer, admin routes. Holds the OAuth
//              client secrets. Public-facing URL.
//
//   'local'  — the bundled backend spawned by Electron on the user's PC. Has
//              opencode, SQLite, uploads, per-user storage. Localhost-only.
//              Validates JWTs issued by hosted; no DB of its own except SQLite.
//
// Default is 'hosted' so existing deployments and `npm run dev` without the env
// var set behave exactly as they always have.

export type CruxRuntime = 'local' | 'hosted';

export const getCruxRuntime = (): CruxRuntime => {
  const raw = process.env.CRUX_RUNTIME;
  if (raw === 'local') return 'local';
  if (raw === 'hosted') return 'hosted';
  return 'hosted';
};

export const isLocalRuntime = (): boolean => getCruxRuntime() === 'local';
export const isHostedRuntime = (): boolean => getCruxRuntime() === 'hosted';

// True only when CRUX_RUNTIME is *explicitly* 'hosted' — i.e. this process is
// the hosted half of a split production deployment (Render). Returns false
// when the env var is unset, which is the dev-mode case where one process
// runs both halves and the channel pipeline handles messages in-process
// without the bridge. Used by channelRouter to decide between "bridge to
// local" and "process here".
export const isExplicitHostedRuntime = (): boolean => process.env.CRUX_RUNTIME === 'hosted';
