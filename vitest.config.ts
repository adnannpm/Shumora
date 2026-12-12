import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // The renderer suite runs on five release targets, and macos-15-intel is roughly an
    // order of magnitude slower than the Linux runners: tests that finish in 4s here have
    // exceeded the 20s default there. Judge behaviour, not runner speed.
    testTimeout: 45_000,
    hookTimeout: 45_000,
    setupFiles: ['./tests/setup-dom.ts'],
    // A DOM query that timed out on a starved runner repeats fine on a second attempt,
    // while a real regression fails both. A release gate should only be red for the latter.
    retry: process.env.CI ? 1 : 0
  }
})
