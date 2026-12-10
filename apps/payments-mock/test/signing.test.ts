import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import { buildCheckoutPayUrlCanonical, buildWebhookSignaturePayload } from '@dropvault/shared';
import {
  signWebhookHeader,
  verifyApiKey,
  verifyCheckoutPayParams,
  type CheckoutPayParams,
} from '../src/signing.js';

const SECRET = 'test-webhook-secret-with-32-plus-chars!';

function makeSignedPayParams(
  overrides: Partial<Omit<CheckoutPayParams, 'sig'>> = {},
  secret = SECRET,
): CheckoutPayParams {
  const base = {
    paymentId: randomUUID(),
    orderId: randomUUID(),
    amountCents: 2499,
    expiresAt: '2026-12-10T23:59:59.000Z',
    returnUrl: 'http://localhost:8080/orders/00000000-0000-0000-0000-000000000001',
    ...overrides,
  };
  const sig = createHmac('sha256', secret)
    .update(buildCheckoutPayUrlCanonical(base), 'utf8')
    .digest('hex');
  return { ...base, sig };
}

describe('payments-mock signing helpers', () => {
  it('verifies valid checkout pay params and rejects tampering of every field', () => {
    const valid = makeSignedPayParams();
    assert.equal(verifyCheckoutPayParams(SECRET, valid), true);

    assert.equal(
      verifyCheckoutPayParams(SECRET, { ...valid, paymentId: randomUUID() }),
      false,
      'tampered paymentId must fail',
    );
    assert.equal(
      verifyCheckoutPayParams(SECRET, { ...valid, orderId: randomUUID() }),
      false,
      'tampered orderId must fail',
    );
    assert.equal(
      verifyCheckoutPayParams(SECRET, { ...valid, amountCents: valid.amountCents + 1 }),
      false,
      'tampered amountCents must fail',
    );
    assert.equal(
      verifyCheckoutPayParams(SECRET, { ...valid, expiresAt: '2026-12-11T00:00:00.000Z' }),
      false,
      'tampered expiresAt must fail',
    );
    assert.equal(
      verifyCheckoutPayParams(SECRET, { ...valid, returnUrl: 'http://evil.example/steal' }),
      false,
      'tampered returnUrl must fail',
    );

    const flippedSig = `${valid.sig[0] === 'a' ? 'b' : 'a'}${valid.sig.slice(1)}`;
    assert.equal(
      verifyCheckoutPayParams(SECRET, { ...valid, sig: flippedSig }),
      false,
      'tampered sig must fail',
    );
    assert.equal(
      verifyCheckoutPayParams(SECRET, { ...valid, sig: 'not-hex'.padEnd(64, 'z') }),
      false,
      'non-hex sig must fail',
    );
    assert.equal(
      verifyCheckoutPayParams('wrong-secret-000000000000000000000', valid),
      false,
      'wrong secret must fail',
    );
    assert.equal(
      verifyCheckoutPayParams(SECRET, { ...valid, sig: valid.sig.slice(0, 63) }),
      false,
      'short sig must fail',
    );
    assert.equal(
      verifyCheckoutPayParams(SECRET, { ...valid, sig: `${valid.sig}0` }),
      false,
      'long sig must fail',
    );
    assert.equal(
      verifyCheckoutPayParams(SECRET, { ...valid, sig: valid.sig.toUpperCase() }),
      true,
      'uppercase hex sig should verify',
    );
    assert.equal(
      verifyCheckoutPayParams(SECRET, { ...valid, returnUrl: 'not-a-valid-url' }),
      false,
      'malformed returnUrl must fail',
    );
  });

  it('rejects non-http(s) returnUrl even when signed with the secret', () => {
    const jsSigned = makeSignedPayParams({ returnUrl: 'javascript:alert(1)' });
    assert.equal(verifyCheckoutPayParams(SECRET, jsSigned), false);

    const dataSigned = makeSignedPayParams({ returnUrl: 'data:text/html,hi' });
    assert.equal(verifyCheckoutPayParams(SECRET, dataSigned), false);

    const httpsSigned = makeSignedPayParams({ returnUrl: 'https://dropvault.example/orders/1' });
    assert.equal(verifyCheckoutPayParams(SECRET, httpsSigned), true);
  });

  it('signs webhook headers matching t=<unix>,v1=<hmacHex> and supports tampering', () => {
    const rawBody = JSON.stringify({
      eventId: 'evt_1',
      type: 'payment.succeeded',
      paymentId: randomUUID(),
      amountCents: 1500,
    });
    const timestampSec = 1765400000;

    const header = signWebhookHeader(SECRET, rawBody, timestampSec);
    const expectedV1 = createHmac('sha256', SECRET)
      .update(buildWebhookSignaturePayload(timestampSec, rawBody), 'utf8')
      .digest('hex');

    assert.equal(header, `t=${timestampSec},v1=${expectedV1}`);

    const tampered = signWebhookHeader(SECRET, rawBody, timestampSec, { tamper: true });
    assert.match(tampered, /^t=1765400000,v1=[0-9a-f]{64}$/);
    assert.notEqual(tampered, header);

    // Deterministic check of both tamper branches (first hex char '0' -> '1' and non-'0' -> '0').
    let tsZero = timestampSec;
    while (
      !signWebhookHeader(SECRET, rawBody, tsZero).includes(',v1=0') &&
      tsZero < timestampSec + 1000
    ) {
      tsZero += 1;
    }
    const cleanZero = signWebhookHeader(SECRET, rawBody, tsZero);
    assert.ok(cleanZero.includes(',v1=0'), 'expected deterministic fixture with leading 0 digest');
    const tamperedZero = signWebhookHeader(SECRET, rawBody, tsZero, { tamper: true });
    assert.ok(tamperedZero.includes(',v1=1'));
    assert.notEqual(tamperedZero, cleanZero);
  });

  it('verifies API keys in constant time and rejects empty, shorter, longer, and mismatched keys', () => {
    const expected = 'provider-api-key-32-chars-minimum!';
    assert.equal(verifyApiKey(expected, expected), true);
    assert.equal(verifyApiKey(undefined, expected), false);
    assert.equal(verifyApiKey('', expected), false);
    assert.equal(verifyApiKey(expected.slice(0, -1), expected), false);
    assert.equal(verifyApiKey(`${expected}x`, expected), false);
    assert.equal(verifyApiKey(`${expected.slice(0, -1)}?`, expected), false);
  });
});
