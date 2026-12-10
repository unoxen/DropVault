import { z } from 'zod';

const EnvSchema = z.object({
  APP_ENV: z.enum(['local', 'production']),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  PUBLIC_URL: z.string().url(),
  API_INTERNAL_URL: z.string().url(),
  WEBHOOK_SECRET: z.string().min(32),
  PROVIDER_API_KEY: z.string().min(32),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
});

export type PaymentsMockConfig = z.infer<typeof EnvSchema>;

export function loadConfig(env: Record<string, string | undefined> = process.env): PaymentsMockConfig {
  const result = EnvSchema.safeParse(env);
  if (!result.success) {
    for (const issue of result.error.issues) {
      const key = issue.path.length > 0 ? issue.path.join('.') : 'ENV';
      console.error(`Invalid env ${key}: ${issue.message}`);
    }
    process.exit(1);
  }
  return result.data;
}
