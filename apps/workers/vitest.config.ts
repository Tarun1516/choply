import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.eval.ts', 'agents/**/*.test.ts', 'trigger/**/*.test.ts'],
    environment: 'node',
    // 10s was tight for the tests that do real socket/DNS work (ssrf, image
    // extraction): they passed in isolation but intermittently exceeded the
    // limit when all six packages ran in parallel, which reads as a flaky CI
    // failure rather than the load problem it is.
    testTimeout: 30_000,
  },
});
