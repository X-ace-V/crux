// lib/prisma.local-stub.ts
// Local-bundle replacement for lib/prisma.ts. The prisma client connects to
// hosted Postgres, which the local Electron-bundled backend cannot reach.
// Any local code that still tries to use it is a bug — the proxy below
// throws loudly at access time so the offending call site is obvious.
//
// Swapped in at build time by esbuild.local.cjs's onResolve plugin.

const trap = (op: string): never => {
  throw new Error(
    `prisma access in local bundle (${op}) — Prisma is hosted-only. ` +
    `Move the data to per-user SQLite (services/storage/database.ts) ` +
    `or call the hosted backend instead.`,
  );
};

export const prisma = new Proxy({} as any, {
  get(_target, prop: string) {
    if (prop === 'then') return undefined; // not a thenable
    return new Proxy({}, {
      get: (_t, op: string) => () => trap(`${prop}.${op}`),
    });
  },
});
