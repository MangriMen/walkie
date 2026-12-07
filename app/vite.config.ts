import { defineConfig } from 'vite'

export default defineConfig({
  // Dev only: the page reaches a local relay (server-node, port 8766) through this dev server at /relay.
  server: {
    host: true,
    port: 5173,
    proxy: { '/relay': { target: 'ws://127.0.0.1:8766', ws: true, rewrite: p => p.replace(/^\/relay/, '') || '/' } },
  },
  build: { target: 'esnext' },
  worker: { format: 'es' },
})
