import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { buildCheckoutPayUrlCanonical, buildWebhookSignaturePayload } from '@dropvault/shared';

const HEX_64_RE = /^[0-9a-f]{64}$/i;

export interface CheckoutPayParams {
  paymentId: string;
  orderId: string;
  amountCents: number;
  expiresAt: string;
  returnUrl: string;
  sig: string;
}

export function isValidReturnUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function verifyCheckoutPayParams(secret: string, params: CheckoutPayParams): boolean {
  if (!HEX_64_RE.test(params.sig)) {
    return false;
  }
  if (!isValidReturnUrl(params.returnUrl)) {
    return false;
  }

  const canonical = buildCheckoutPayUrlCanonical({
    paymentId: params.paymentId,
    orderId: params.orderId,
    amountCents: params.amountCents,
    expiresAt: params.expiresAt,
    returnUrl: params.returnUrl,
  });

  const expected = createHmac('sha256', secret).update(canonical, 'utf8').digest();
  const provided = Buffer.from(params.sig, 'hex');

  return expected.length === provided.length && timingSafeEqual(expected, provided);
}

export function signWebhookHeader(
  secret: string,
  rawBody: string,
  timestampSec: number,
  options?: { tamper?: boolean },
): string {
  const v1 = createHmac('sha256', secret)
    .update(buildWebhookSignaturePayload(timestampSec, rawBody), 'utf8')
    .digest('hex');

  const finalV1 = options?.tamper ? `${v1[0] === '0' ? '1' : '0'}${v1.slice(1)}` : v1;
  return `t=${timestampSec},v1=${finalV1}`;
}

export function verifyApiKey(provided: string | undefined, expected: string): boolean {
  if (!provided) {
    return false;
  }
  const providedDigest = createHash('sha256').update(provided, 'utf8').digest();
  const expectedDigest = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}
