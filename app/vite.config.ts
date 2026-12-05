import { defineConfig } from 'vite'

export default defineConfig({
  // Dev only: the phone reaches the Whisper container through this dev server
  // (Docker publishes port 8765 on loopback only), so no extra firewall rule or port is needed.
  server: { host: true, port: 5173, proxy: { '/stt': { target: 'ws://127.0.0.1:8765', ws: true, rewrite: () => '' },
      '/relay': { target: 'ws://127.0.0.1:8766', ws: true, rewrite: () => '' } } },
  build: { target: 'esnext' },
  worker: { format: 'es' },
})
