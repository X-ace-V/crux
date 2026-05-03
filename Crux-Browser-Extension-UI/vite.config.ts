import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'

// Production builds run through terser with drop_console + drop_debugger so
// the shipped extension lands on chrome://extensions with an empty
// service-worker console and no red "Errors" badge for testers running in
// Developer Mode. Dev (`vite dev`) skips minification entirely and keeps
// console output for local debugging.
//
// We use terser instead of Vite v8's default rolldown/oxc minifier because
// oxc doesn't yet expose a stable drop_console flag — terser does, and the
// extra build-time cost is negligible for a single-bundle extension.
export default defineConfig(({ command }) => ({
  plugins: [react(), tailwindcss()],
  base: './',
  build: {
    outDir: path.resolve(__dirname, '..', 'Crux-Browser-MCP'),
    emptyOutDir: false,
    minify: command === 'build' ? 'terser' : false,
    terserOptions: {
      compress: {
        drop_console: true,
        drop_debugger: true,
      },
    },
    rollupOptions: {
      input: 'sidepanel.html',
      output: {
        entryFileNames: 'sidepanel-assets/[name]-[hash].js',
        chunkFileNames: 'sidepanel-assets/[name]-[hash].js',
        assetFileNames: 'sidepanel-assets/[name]-[hash].[ext]',
      },
    },
  },
  server: {
    port: 5174,
  },
}))
