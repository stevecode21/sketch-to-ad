import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'INK_')
  const recognitionApiUrl = env.INK_RECOGNITION_API_URL || 'http://localhost:8080'
  const adEditApiUrl = env.INK_AD_EDIT_API_URL || 'http://localhost:8787'

  return {
    envPrefix: 'INK_',
    plugins: [react()],
    server: {
      allowedHosts: ['b944-128-31-33-154.ngrok-free.app'],
      proxy: {
        '/api/recognition': {
          target: recognitionApiUrl,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/recognition/, ''),
        },
        '/api/ad-edit': {
          target: adEditApiUrl,
          changeOrigin: true,
        },
      },
    },
  }
})
