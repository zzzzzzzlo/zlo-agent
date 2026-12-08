import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'

const hostPort = process.env.ZLO_TELEMETRY_PORT || '4557'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api/host': {
        target: `http://127.0.0.1:${hostPort}`,
        changeOrigin: true,
        rewrite: p => p.replace(/^\/api\/host/, '/v1'),
      },
    },
  },
})
