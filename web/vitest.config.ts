import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./test/setup.ts'],
    include: ['test/**/*.test.{ts,tsx}'],
    maxWorkers: 2,
    fileParallelism: false,
    testTimeout: 20000,
    hookTimeout: 20000,
  },
});
