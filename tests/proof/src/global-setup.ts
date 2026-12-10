import { TestClockResponse } from '@dropvault/shared';
import { loadProofEnv } from './env.js';

async function resetServerClock(apiUrl: string, token: string): Promise<number> {
  const res = await fetch(`${apiUrl.replace(/\/+$/, '')}/__test/clock/reset`, {
    method: 'POST',
    headers: {
      'x-test-token': token,
    },
    signal: AbortSignal.timeout(10_000),
  });
  const rawText = await res.text();
  if (res.status !== 200) {
    throw new Error(`Clock reset failed with HTTP ${res.status}: ${rawText}`);
  }
  const parsed = TestClockResponse.parse(JSON.parse(rawText) as unknown);
  return parsed.offsetMs;
}

export async function setup(): Promise<() => Promise<void>> {
  const env = loadProofEnv();
  const offsetMs = await resetServerClock(env.API_URL, env.TEST_CONTROL_TOKEN);
  if (offsetMs !== 0) {
    throw new Error(`Expected clock offsetMs === 0 after reset, got ${offsetMs}`);
  }

  return async () => {
    try {
      const resetOffset = await resetServerClock(env.API_URL, env.TEST_CONTROL_TOKEN);
      if (resetOffset !== 0) {
        process.stderr.write(
          `[proof-tests globalSetup teardown] Unexpected clock offsetMs=${resetOffset} after reset\n`,
        );
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      process.stderr.write(`[proof-tests globalSetup teardown] Clock reset failed: ${message}\n`);
    }
  };
}
