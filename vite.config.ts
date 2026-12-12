import { defineConfig } from 'vitest/config';

// GitHub Pages serves the site from /<repo-name>/. Dev and preview use the
// same base so local URLs behave exactly like production.
export default defineConfig({
  base: '/swingframe/',
  server: { host: true },
  preview: { host: true },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});
