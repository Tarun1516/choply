import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Include *.suite.test.ts too: the eval suites (extraction, discovery,
    // memory, scaling, partner, safety) are the CI gate for AI behaviour and
    // were silently skipped because the glob only matched *.test.ts.
    include: ['src/**/*.test.ts', 'src/**/*.suite.test.ts'],
    environment: 'node',
    testTimeout: 10_000,
  },
});
