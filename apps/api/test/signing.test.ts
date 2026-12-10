import { createHmac } from 'node:crypto';
import { buildCheckoutPayUrlCanonical, buildWebhookSignaturePayload } from '@dropvault/shared';
import { describe, expect, it } from 'vitest';
import {
  signCheckoutPayUrl,
  signWebhookHeader,
  verifyWebhookSignature,
} from '../src/payments/signing.js';

const SECRET = 'test-webhook-secret-at-least-32-chars!!';

describe('HMAC signing and verification', () => {
  it('signCheckoutPayUrl builds deterministic HMAC over canonical payload and detects parameter tampering', () => {
    const config = {
      PAYMENTS_PUBLIC_URL: 'http://localhost:4000/',
      PUBLIC_APP_URL: 'http://localhost:5173/',
      WEBHOOK_SECRET: SECRET,
    };
    const params = {
      paymentId: '11111111-1111-4111-8111-111111111111',
      orderId: '22222222-2222-4222-8222-222222222222',
      amountCents: 2499,
      expiresAt: new Date('2026-08-01T12:07:00.000Z'),
      requestId: '33333333-3333-4333-8333-333333333333',
    };

    const urlStr = signCheckoutPayUrl(config, params);
    const parsed = new URL(urlStr);

    expect(parsed.origin).toBe('http://localhost:4000');
    expect(parsed.pathname).toBe('/pay');
    expect(parsed.searchParams.get('paymentId')).toBe(params.paymentId);
    expect(parsed.searchParams.get('orderId')).toBe(params.orderId);
    expect(parsed.searchParams.get('amountCents')).toBe('2499');
    expect(parsed.searchParams.get('expiresAt')).toBe('2026-08-01T12:07:00.000Z');
    expect(parsed.searchParams.get('returnUrl')).toBe(
      `http://localhost:5173/orders/${params.orderId}`,
    );
    expect(parsed.searchParams.get('requestId')).toBe(params.requestId);

    const canonical = buildCheckoutPayUrlCanonical({
      paymentId: parsed.searchParams.get('paymentId')!,
      orderId: parsed.searchParams.get('orderId')!,
      amountCents: Number(parsed.searchParams.get('amountCents')),
      expiresAt: parsed.searchParams.get('expiresAt')!,
      returnUrl: parsed.searchParams.get('returnUrl')!,
    });
    const expectedSig = createHmac('sha256', SECRET).update(canonical, 'utf8').digest('hex');
    expect(parsed.searchParams.get('sig')).toBe(expectedSig);

    // Tampering any signed field invalidates signature
    const tamperedCanonical = buildCheckoutPayUrlCanonical({
      paymentId: parsed.searchParams.get('paymentId')!,
      orderId: parsed.searchParams.get('orderId')!,
      amountCents: 1,
      expiresAt: parsed.searchParams.get('expiresAt')!,
      returnUrl: parsed.searchParams.get('returnUrl')!,
    });
    const tamperedSig = createHmac('sha256', SECRET)
      .update(tamperedCanonical, 'utf8')
      .digest('hex');
    expect(tamperedSig).not.toBe(expectedSig);
  });

  it('verifyWebhookSignature validates signature, raw body, secret, format, and wall-clock skew', () => {
    const rawStr = JSON.stringify({
      eventId: 'evt_1',
      type: 'payment.succeeded',
      paymentId: '11111111-1111-4111-8111-111111111111',
      amountCents: 2499,
    });
    const rawBody = Buffer.from(rawStr, 'utf8');
    const wallSec = 1_750_000_000;
    const wallMs = wallSec * 1000;

    const header = signWebhookHeader(SECRET, rawBody, wallSec);
    const manualSig = createHmac('sha256', SECRET)
      .update(buildWebhookSignaturePayload(wallSec, rawStr), 'utf8')
      .digest('hex');
    expect(header).toBe(`t=${wallSec},v1=${manualSig}`);

    // Valid
    expect(
      verifyWebhookSignature({
        header,
        rawBody,
        secret: SECRET,
        nowWallMs: wallMs,
      }),
    ).toEqual({ ok: true, timestampSec: wallSec });

    // Optional whitespace around comma and uppercase hex in v1 are accepted
    expect(
      verifyWebhookSignature({
        header: `t=${wallSec}, v1=${manualSig.toUpperCase()}`,
        rawBody,
        secret: SECRET,
        nowWallMs: wallMs,
      }),
    ).toEqual({ ok: true, timestampSec: wallSec });

    // Boundary skew: exactly +300s and -300s pass; +301s and -301s fail
    expect(
      verifyWebhookSignature({
        header,
        rawBody,
        secret: SECRET,
        nowWallMs: (wallSec + 300) * 1000,
      }).ok,
    ).toBe(true);
    expect(
      verifyWebhookSignature({
        header,
        rawBody,
        secret: SECRET,
        nowWallMs: (wallSec - 300) * 1000,
      }).ok,
    ).toBe(true);
    expect(
      verifyWebhookSignature({
        header,
        rawBody,
        secret: SECRET,
        nowWallMs: (wallSec + 301) * 1000,
      }),
    ).toEqual({ ok: false, reason: 'timestamp_skew_exceeded' });
    expect(
      verifyWebhookSignature({
        header,
        rawBody,
        secret: SECRET,
        nowWallMs: (wallSec - 301) * 1000,
      }),
    ).toEqual({ ok: false, reason: 'timestamp_skew_exceeded' });

    // Tampered body fails
    expect(
      verifyWebhookSignature({
        header,
        rawBody: Buffer.from(rawStr.replace('2499', '2500'), 'utf8'),
        secret: SECRET,
        nowWallMs: wallMs,
      }),
    ).toEqual({ ok: false, reason: 'signature_mismatch' });

    // Wrong secret fails
    expect(
      verifyWebhookSignature({
        header,
        rawBody,
        secret: 'wrong-secret-at-least-32-characters-long',
        nowWallMs: wallMs,
      }),
    ).toEqual({ ok: false, reason: 'signature_mismatch' });

    // Missing or malformed headers fail
    expect(
      verifyWebhookSignature({
        header: undefined,
        rawBody,
        secret: SECRET,
        nowWallMs: wallMs,
      }),
    ).toEqual({ ok: false, reason: 'missing_signature_header' });

    for (const bad of [
      '',
      't=abc,v1=' + '0'.repeat(64),
      `t=${wallSec},v1=short`,
      `t=${wallSec},v1=${'0'.repeat(64)},extra=1`,
      ` v1=${'0'.repeat(64)},t=${wallSec}`,
    ]) {
      expect(
        verifyWebhookSignature({
          header: bad,
          rawBody,
          secret: SECRET,
          nowWallMs: wallMs,
        }).ok,
      ).toBe(false);
    }
  });
});
