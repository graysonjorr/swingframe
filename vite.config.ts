import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
};

// GitHub Pages serves the site from /<repo-name>/. Dev and preview use the
// same base so local URLs behave exactly like production.
export default defineConfig({
  base: '/swingframe/',
  define: {
    // Recorded in every saved swing (analysis.appVersion).
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  server: { host: true },
  preview: { host: true },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});
