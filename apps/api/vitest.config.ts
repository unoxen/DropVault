import { existsSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

if (!process.env.DATABASE_URL) {
  const rootEnv = path.resolve(import.meta.dirname, '../../.env');
  if (existsSync(rootEnv)) {
    process.loadEnvFile(rootEnv);
  }
}

export default defineConfig({
  resolve: {
    conditions: ['@dropvault/source'],
    alias: {
      '@dropvault/shared': path.resolve(import.meta.dirname, '../../packages/shared/src/index.ts'),
    },
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
});
