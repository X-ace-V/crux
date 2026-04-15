// config/hostedUrl.ts
// Base URL for reaching the hosted Crux backend.
//
//   Dev:  CRUX_HOSTED_URL unset → 'http://localhost:3000'. In dev you run the
//         hosted backend on port 3000 AND the Electron-spawned local backend on
//         47561–47570. Local's hostedClient calls localhost:3000 as "hosted".
//
//   Prod: CRUX_HOSTED_URL='https://api.crux.org.in' (baked into the Electron
//         build at release time via electron-builder env injection).

export const HOSTED_URL: string = process.env.CRUX_HOSTED_URL || 'http://localhost:3000';
