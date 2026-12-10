import { z } from 'zod';

const ProofEnvSchema = z.object({
  API_URL: z.string().url().default('http://localhost:8080'),
  PAYMENTS_URL: z.string().url().default('http://localhost:4000'),
  TEST_CONTROL_TOKEN: z.string().min(32),
});

export type ProofEnv = z.infer<typeof ProofEnvSchema>;

export function loadProofEnv(env: Record<string, string | undefined> = process.env): ProofEnv {
  const result = ProofEnvSchema.safeParse(env);
  if (!result.success) {
    const details = result.error.issues
      .map((i) => `${i.path.join('.') || 'ENV'}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid proof test environment: ${details}`);
  }
  return result.data;
}
