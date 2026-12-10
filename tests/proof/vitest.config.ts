import { existsSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vitest/config';
import { BaseSequencer, type TestSpecification } from 'vitest/node';
import { ProofReporter } from './src/reporter.js';

if (!process.env.TEST_CONTROL_TOKEN || !process.env.PROVIDER_API_KEY) {
  const rootEnv = path.resolve(import.meta.dirname, '../../.env');
  if (existsSync(rootEnv)) {
    process.loadEnvFile(rootEnv);
  }
}

const repeat = Math.max(1, Number(process.env.PROOF_REPEAT ?? 1) || 1);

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
    globalSetup: ['./src/global-setup.ts'],
    reporters: ['default', new ProofReporter()],
    testTimeout: 60_000 * repeat,
    hookTimeout: 30_000,
    sequence: {
      sequencer: FilenameSequencer,
    },
  },
});
