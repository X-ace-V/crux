// config/hostedUrl.ts
// Base URL for reaching the hosted Crux backend.
//
//   Dev:  CRUX_HOSTED_URL unset → 'http://localhost:3000'. In dev you run the
//         hosted backend on port 3000 AND the Electron-spawned local backend on
//         47561–47570. Local's hostedClient calls localhost:3000 as "hosted".
//
//   Prod: CRUX_HOSTED_URL='https://api.crux.org.in' (baked into the Electron
//         build at release time via electron-builder env injection).

// 127.0.0.1 instead of localhost: on Windows, Node's DNS resolves localhost
// to ::1 first, but Fastify defaults to listening on 127.0.0.1 (IPv4 only).
// The mismatch causes intermittent fetch failures and SSE 'terminated' errors
// from the local backend's drain consumer. Forcing IPv4 sidesteps it.
export const HOSTED_URL: string = process.env.CRUX_HOSTED_URL || 'http://127.0.0.1:3000';
