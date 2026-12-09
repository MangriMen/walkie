import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import solid from '@solidjs/vite-plugin'
import { defineConfig } from 'vite'

const { version } = JSON.parse(readFileSync(new URL('./app.json', import.meta.url), 'utf8'))

export default defineConfig({
  plugins: [solid()],
  // Dev only: the page reaches a local relay (server-node, port 8766) through this dev server at /relay.
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/relay': {
        target: 'ws://127.0.0.1:8766',
        ws: true,
        rewrite: p => p.replace(/^\/relay/, '') || '/',
      },
    },
  },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  define: { __APP_VERSION__: JSON.stringify(version) },
  build: { target: 'esnext' },
  worker: { format: 'es' },
})
