import { defineConfig } from 'vitest/config'

// One run for every package. Some tests wait for real timers and derive keys with 600 000 PBKDF2 rounds, hence the long timeout.
export default defineConfig({
  test: {
    include: ['{app,relay-core,server-node,server-cf}/test/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
})
