import { createHmac, timingSafeEqual } from 'node:crypto';
import { buildCheckoutPayUrlCanonical } from '@dropvault/shared';
import type { AppConfig } from '../config.js';

const WEBHOOK_SIG_RE = /^t=(\d+)[ \t]*,[ \t]*v1=([0-9a-f]{64})$/i;

export function signCheckoutPayUrl(
  config: Pick<AppConfig, 'PAYMENTS_PUBLIC_URL' | 'PUBLIC_APP_URL' | 'WEBHOOK_SECRET'>,
  params: {
    paymentId: string;
    orderId: string;
    amountCents: number;
    expiresAt: Date;
    requestId: string;
  },
): string {
  const returnUrl = `${config.PUBLIC_APP_URL.replace(/\/$/, '')}/orders/${params.orderId}`;
  const expiresAtIso = params.expiresAt.toISOString();
  const canonical = buildCheckoutPayUrlCanonical({
    paymentId: params.paymentId,
    orderId: params.orderId,
    amountCents: params.amountCents,
    expiresAt: expiresAtIso,
    returnUrl,
  });

  const sig = createHmac('sha256', config.WEBHOOK_SECRET).update(canonical, 'utf8').digest('hex');

  const payUrl = new URL(`${config.PAYMENTS_PUBLIC_URL.replace(/\/$/, '')}/pay`);
  payUrl.searchParams.set('paymentId', params.paymentId);
  payUrl.searchParams.set('orderId', params.orderId);
  payUrl.searchParams.set('amountCents', String(params.amountCents));
  payUrl.searchParams.set('expiresAt', expiresAtIso);
  payUrl.searchParams.set('returnUrl', returnUrl);
  payUrl.searchParams.set('requestId', params.requestId);
  payUrl.searchParams.set('sig', sig);

  return payUrl.toString();
}

export function signWebhookHeader(
  secret: string,
  rawBody: string | Buffer,
  timestampSec: number,
): string {
  const v1 = createHmac('sha256', secret)
    .update(`${timestampSec}.`, 'utf8')
    .update(rawBody)
    .digest('hex');
  return `t=${timestampSec},v1=${v1}`;
}

export type VerifyWebhookResult =
  { ok: true; timestampSec: number } | { ok: false; reason: string };

export function verifyWebhookSignature(options: {
  header: string | undefined;
  rawBody: Buffer;
  secret: string;
  nowWallMs?: number;
  maxSkewSec?: number;
}): VerifyWebhookResult {
  const { header, rawBody, secret, nowWallMs = Date.now(), maxSkewSec = 300 } = options;

  if (!header) {
    return { ok: false, reason: 'missing_signature_header' };
  }

  const match = WEBHOOK_SIG_RE.exec(header);
  if (!match) {
    return { ok: false, reason: 'malformed_signature_header' };
  }

  const timestampSec = Number(match[1]);
  if (!Number.isSafeInteger(timestampSec)) {
    return { ok: false, reason: 'invalid_timestamp' };
  }

  // Webhook replay window uses real wall-clock time, never the controllable test clock.
  const nowSec = Math.floor(nowWallMs / 1000);
  if (Math.abs(nowSec - timestampSec) > maxSkewSec) {
    return { ok: false, reason: 'timestamp_skew_exceeded' };
  }

  const expected = createHmac('sha256', secret)
    .update(`${timestampSec}.`, 'utf8')
    .update(rawBody)
    .digest();
  const provided = Buffer.from(match[2]!, 'hex');

  if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
    return { ok: false, reason: 'signature_mismatch' };
  }

  return { ok: true, timestampSec };
}
