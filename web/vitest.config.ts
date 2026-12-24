import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./test/setup.ts'],
    include: ['test/**/*.test.{ts,tsx}'],
    // Keep worker footprint predictable (max 2 forks, 768MB heap each) with full per-file isolation.
    pool: 'forks',
    maxWorkers: 2,
    execArgv: ['--max-old-space-size=768'],
    fileParallelism: true,
    testTimeout: 20000,
    hookTimeout: 20000,
  },
});
