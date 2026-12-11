import { z } from 'zod';

const EnvSchema = z
  .object({
    APP_ENV: z.enum(['local', 'production']),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    PUBLIC_URL: z.string().url(),
    API_INTERNAL_URL: z.string().url(),
    WEBHOOK_SECRET: z.string().min(32),
    PROVIDER_API_KEY: z.string().min(32),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
  })
  .superRefine((val, ctx) => {
    if (val.APP_ENV === 'production') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['APP_ENV'],
        message: 'payments-mock cannot run when APP_ENV=production',
      });
    }
  });

export type PaymentsMockConfig = z.infer<typeof EnvSchema>;

export interface ConfigIssue {
  key: string;
  reason: string;
}

export class ConfigError extends Error {
  readonly issues: ConfigIssue[];

  constructor(issues: ConfigIssue[]) {
    super(`Invalid configuration: ${issues.map((i) => `${i.key} (${i.reason})`).join('; ')}`);
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

export function parseConfig(env: Record<string, string | undefined>): PaymentsMockConfig {
  const result = EnvSchema.safeParse(env);
  if (!result.success) {
    const issues: ConfigIssue[] = result.error.issues.map((issue) => ({
      key: issue.path.length > 0 ? issue.path.join('.') : 'ENV',
      reason: issue.message,
    }));
    throw new ConfigError(issues);
  }
  return result.data;
}

export function loadConfig(
  env: Record<string, string | undefined> = process.env,
): PaymentsMockConfig {
  try {
    return parseConfig(env);
  } catch (err) {
    if (err instanceof ConfigError) {
      for (const issue of err.issues) {
        console.error(`Invalid env ${issue.key}: ${issue.reason}`);
      }
      process.exit(1);
    }
    throw err;
  }
}
