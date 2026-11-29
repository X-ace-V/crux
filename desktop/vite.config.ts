import { defineConfig, type Plugin } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import fs from 'node:fs'

// Excalidraw cards load their fonts from dist/excalidraw-assets instead of esm.sh
// (see ExcalidrawCard.tsx). Dev serves them straight from node_modules.
const copyExcalidrawFonts = (): Plugin => ({
  name: 'copy-excalidraw-fonts',
  apply: 'build',
  closeBundle() {
    fs.cpSync('node_modules/@excalidraw/excalidraw/dist/prod/fonts', 'dist/excalidraw-assets/fonts', { recursive: true })
  },
})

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
  plugins: [tailwindcss(), copyExcalidrawFonts()],
  define: {
    'process.env.IS_PREACT': JSON.stringify('false'),
  },
  esbuild: {
    drop: mode === 'production' ? ['console', 'debugger'] : [],
  },
  build: {
    sourcemap: false,
  },
  // electron/main.js loads exactly localhost:5173; fail instead of drifting to 5174 while a foreign server holds 5173.
  server: { port: 5173, strictPort: true },
}))