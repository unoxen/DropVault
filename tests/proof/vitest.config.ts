import { existsSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vitest/config';
import { BaseSequencer, type TestSpecification } from 'vitest/node';

if (!process.env.TEST_CONTROL_TOKEN) {
  const rootEnv = path.resolve(import.meta.dirname, '../../.env');
  if (existsSync(rootEnv)) {
    process.loadEnvFile(rootEnv);
  }
}

class FilenameSequencer extends BaseSequencer {
  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    return [...files].sort((a, b) =>
      path.basename(a.moduleId).localeCompare(path.basename(b.moduleId), 'en'),
    );
  }
}

export default defineConfig({
  resolve: {
    conditions: process.env.NODE_ENV === 'production' ? [] : ['@dropvault/source'],
  },
  test: {
    environment: 'node',
    include: ['**/*.proof.ts'],
    fileParallelism: false,
    testTimeout: 60_000,
    sequence: {
      sequencer: FilenameSequencer,
    },
  },
});
