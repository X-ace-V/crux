import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: './',
  build: {
    outDir: path.resolve(__dirname, '..', 'Crux-Browser-MCP'),
    emptyOutDir: false,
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
})
