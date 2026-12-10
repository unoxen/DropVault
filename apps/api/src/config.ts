import { z } from 'zod';

const optionalNonEmptyString = z.preprocess(
  (v) => (v === '' ? undefined : v),
  z.string().min(1).optional(),
);

const booleanString = z.preprocess((v) => {
  if (typeof v === 'boolean') return v;
  if (v === undefined || v === '' || v === 'false') return false;
  if (v === 'true') return true;
  return v;
}, z.boolean());

const EnvSchema = z
  .object({
    APP_ENV: z.enum(['local', 'production']),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    DATABASE_URL: z.string().min(1).url(),
    DB_POOL_MAX: z.coerce.number().int().min(1).max(200).default(20),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    WEB_DIST_DIR: optionalNonEmptyString,
    PUBLIC_APP_URL: z.string().url(),
    PAYMENTS_PUBLIC_URL: z.string().url(),
    PAYMENTS_INTERNAL_URL: z.string().url(),
    WEBHOOK_SECRET: z.string().min(32),
    PROVIDER_API_KEY: z.string().min(32),
    TEST_CONTROLS: booleanString.default(false),
    TEST_CONTROL_TOKEN: z.preprocess(
      (v) => (v === '' ? undefined : v),
      z.string().min(32).optional(),
    ),
    RESERVATION_TTL_SECONDS: z.coerce.number().int().positive().default(420),
    GIFT_CLAIM_TTL_HOURS: z.coerce.number().int().positive().default(72),
    SESSION_TTL_HOURS: z.coerce.number().int().positive().default(24),
  })
  .superRefine((val, ctx) => {
    if (val.TEST_CONTROLS && val.APP_ENV === 'production') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['TEST_CONTROLS'],
        message: 'TEST_CONTROLS cannot be enabled when APP_ENV=production',
      });
    }
    if (val.TEST_CONTROLS && !val.TEST_CONTROL_TOKEN) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['TEST_CONTROL_TOKEN'],
        message: 'TEST_CONTROL_TOKEN is required when TEST_CONTROLS=true',
      });
    }
  });

export type AppConfig = z.infer<typeof EnvSchema>;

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

export function parseConfig(env: Record<string, string | undefined>): AppConfig {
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

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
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
