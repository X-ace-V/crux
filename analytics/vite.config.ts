import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Local-only dashboard. Runs on port 5174 to avoid colliding with the Crux frontend (5173).
// Vite proxy forwards /admin/* to the Crux backend so we don't deal with CORS.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const backendUrl = env.VITE_BACKEND_URL || 'http://localhost:3000'

  return {
    plugins: [react(), tailwindcss()],
    server: {
      port: 5174,
      proxy: {
        '/admin': {
          target: backendUrl,
          changeOrigin: true,
        },
      },
    },
  }
})
