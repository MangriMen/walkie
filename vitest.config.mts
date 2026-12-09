import { fileURLToPath } from 'node:url'

import { defineConfig } from 'vitest/config'

// One run for every package. Some tests wait for real timers and derive keys with 600 000 PBKDF2 rounds, hence the long timeout.
// Two projects: everything in Node, and the phone screen tests (app/test/ui-*) in a DOM (happy-dom) with the app's own
// Vite config (the Solid plugin for .tsx, __APP_VERSION__). The Solid plugin stays out of the Node project: in test mode
// it adds the `browser` resolve condition, which the relay tests must not get.
const UI_TESTS = 'app/test/ui-*.test.{ts,tsx}'

export default defineConfig({
  // `@/` is the app's src folder (app/tsconfig.json paths, app/vite.config.ts).
  resolve: { alias: { '@': fileURLToPath(new URL('./app/src', import.meta.url)) } },
  test: {
    testTimeout: 60_000,
    hookTimeout: 60_000,
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          include: ['{app,relay-core,server-node,server-cf}/test/**/*.test.ts'],
          exclude: [UI_TESTS, '**/node_modules/**'],
          environment: 'node',
        },
      },
      {
        extends: './app/vite.config.ts',
        test: {
          name: 'ui',
          include: [UI_TESTS],
          environment: 'happy-dom',
        },
      },
    ],
  },
})
