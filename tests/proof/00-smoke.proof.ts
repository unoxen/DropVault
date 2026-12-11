import { HealthResponse } from '@dropvault/shared';
import { describe, expect, it } from 'vitest';
import { loadProofEnv } from './src/env.js';

const env = loadProofEnv();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

describe('00-smoke', () => {
  it('API /api/health returns 200 with db up, no-store, x-request-id, and valid HealthResponse', async () => {
    const res = await fetch(`${env.API_URL}/api/health`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-request-id')).toMatch(UUID_RE);

    const body: unknown = await res.json();
    const parsed = HealthResponse.safeParse(body);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.status).toBe('ok');
      expect(parsed.data.db).toBe('up');
      expect(parsed.data.clockOffsetMs).toBe(0);
    }
  });

  it('payments-mock /health returns 200', async () => {
    const res = await fetch(`${env.PAYMENTS_URL}/health`);
    expect(res.status).toBe(200);

    const body = (await res.json()) as { status?: string };
    expect(body.status).toBe('ok');
  });
});
