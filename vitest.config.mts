import { fileURLToPath } from 'node:url'

import { defineConfig } from 'vitest/config'

// One run for every package. Some tests wait for real timers and derive keys with 600 000 PBKDF2 rounds, hence the long timeout.
// The app's tests sit next to the code (`x.ts` + `x.test.ts`); the ones across several files are in `<module>/test/`.
// Two projects: everything in Node, and the phone screen tests (apps/app/src/app/ui/test) in a DOM (happy-dom) with the app's
// own Vite config (the Solid plugin for .tsx, __APP_VERSION__). The Solid plugin stays out of the Node project: in test
// mode it adds the `browser` resolve condition, which the relay tests must not get.
const UI_TESTS = 'apps/app/src/app/ui/test/**/*.test.{ts,tsx}'

export default defineConfig({
  // `@/` is the app's src folder (apps/app/tsconfig.json paths, apps/app/vite.config.ts).
  resolve: { alias: { '@': fileURLToPath(new URL('./apps/app/src', import.meta.url)) } },
  test: {
    testTimeout: 60_000,
    hookTimeout: 60_000,
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          include: [
            'apps/app/src/**/*.test.ts',
            '{apps/server-node,apps/server-cf,packages/relay-core}/test/**/*.test.ts',
          ],
          exclude: [UI_TESTS, '**/node_modules/**'],
          environment: 'node',
        },
      },
      {
        extends: './apps/app/vite.config.ts',
        test: {
          name: 'ui',
          include: [UI_TESTS],
          environment: 'happy-dom',
        },
      },
    ],
  },
})
