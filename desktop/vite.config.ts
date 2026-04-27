import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'

// In production builds, esbuild physically deletes every `console.*` and
// `debugger` statement from the renderer bundle. Dev mode keeps them so
// developers can iterate normally. Source maps are off in prod so the bundled
// JS can't be cross-referenced back to the TypeScript source via DevTools
// (defense in depth — DevTools is also disabled in the packaged Electron app).
export default defineConfig(({ mode }) => ({
  // Relative base so the packaged Electron renderer (loaded via file:// from
  // inside app.asar) resolves /assets/* against index.html's directory rather
  // than the filesystem root. Without this, packaged builds boot to a blank
  // window because the JS bundle 404s.
  base: './',
  plugins: [tailwindcss()],
  define: {
    'process.env.IS_PREACT': JSON.stringify('false'),
  },
  esbuild: {
    drop: mode === 'production' ? ['console', 'debugger'] : [],
  },
  build: {
    sourcemap: false,
  },
}))