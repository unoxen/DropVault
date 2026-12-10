import { randomUUID } from 'node:crypto';
import { WebhookEventType, type MockDeliveryRecordDto } from '@dropvault/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { PaymentsMockConfig } from '../config.js';
import type { WebhookDispatcher } from '../dispatcher.js';
import { verifyCheckoutPayParams } from '../signing.js';
import type { MockStore } from '../state.js';

const PayParamsSchema = z.object({
  paymentId: z.string().uuid(),
  orderId: z.string().uuid(),
  amountCents: z.coerce.number().int().positive().max(2_147_483_647),
  expiresAt: z.string().datetime({ offset: true }),
  returnUrl: z.string().url(),
  requestId: z.string().uuid().optional(),
  sig: z.string().min(64).max(64),
});

type PayParams = z.infer<typeof PayParamsSchema>;

const PayActionSchema = PayParamsSchema.extend({
  action: z.enum([
    'succeed',
    'fail',
    'slow',
    'chaos',
    'stay_succeed',
    'stay_fail',
    'stay_tampered',
  ]),
  slowDelayMs: z.coerce.number().int().min(100).max(15_000).optional(),
});

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function renderInvalidLinkHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Invalid Payment Link — DropVault Mock Provider</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #e2e8f0; margin: 0; padding: 2rem; }
    .card { max-width: 600px; margin: 2rem auto; background: #1e293b; border: 1px solid #dc2626; border-radius: 10px; padding: 1.5rem; }
    h1 { margin-top: 0; color: #fca5a5; font-size: 1.25rem; }
    p { color: #cbd5e1; line-height: 1.5; }
  </style>
</head>
<body>
  <main class="card">
    <h1>Invalid or tampered payment link</h1>
    <p>This checkout link failed signature or parameter validation. Return to DropVault and start checkout again.</p>
  </main>
</body>
</html>`;
}

function buildSelfPayUrl(params: PayParams): string {
  const url = new URL('/pay', 'http://localhost');
  url.searchParams.set('paymentId', params.paymentId);
  url.searchParams.set('orderId', params.orderId);
  url.searchParams.set('amountCents', String(params.amountCents));
  url.searchParams.set('expiresAt', params.expiresAt);
  url.searchParams.set('returnUrl', params.returnUrl);
  if (params.requestId) {
    url.searchParams.set('requestId', params.requestId);
  }
  url.searchParams.set('sig', params.sig);
  return `${url.pathname}${url.search}`;
}

function renderHiddenFields(params: PayParams): string {
  const fields: Array<[string, string]> = [
    ['paymentId', params.paymentId],
    ['orderId', params.orderId],
    ['amountCents', String(params.amountCents)],
    ['expiresAt', params.expiresAt],
    ['returnUrl', params.returnUrl],
    ['sig', params.sig],
  ];
  if (params.requestId) {
    fields.push(['requestId', params.requestId]);
  }
  return fields
    .map(
      ([name, val]) =>
        `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(val)}">`,
    )
    .join('\n      ');
}

function renderDeliveriesRows(deliveries: MockDeliveryRecordDto[]): string {
  if (deliveries.length === 0) {
    return '<tr><td colspan="9" class="muted">No webhooks delivered for this payment yet.</td></tr>';
  }
  return deliveries
    .map((d, idx) => {
      const httpDisplay = d.httpStatus === null ? 'ERR' : String(d.httpStatus);
      const resultDisplay = d.apiResult ?? d.error ?? '-';
      return `<tr>
        <td>${idx + 1}</td>
        <td><code>${escapeHtml(d.sentAt)}</code></td>
        <td><code>${escapeHtml(d.eventId)}</code></td>
        <td><code>${escapeHtml(d.type)}</code></td>
        <td>${d.tampered ? 'yes' : 'no'}</td>
        <td>${escapeHtml(httpDisplay)}</td>
        <td><code>${escapeHtml(resultDisplay)}</code></td>
        <td>${d.durationMs} ms</td>
        <td><code>${escapeHtml(d.requestId)}</code></td>
      </tr>`;
    })
    .join('\n      ');
}

function renderPayHtml(params: PayParams, deliveries: MockDeliveryRecordDto[]): string {
  const amountUsd = `$${(params.amountCents / 100).toFixed(2)}`;
  const hiddenInputs = renderHiddenFields(params);
  const deliveryRows = renderDeliveriesRows(deliveries);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>DropVault Mock Payment Provider</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #e2e8f0; margin: 0; padding: 1.5rem; }
    .wrap { max-width: 960px; margin: 0 auto; display: grid; gap: 1.25rem; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 10px; padding: 1.25rem; }
    .badge { display: inline-block; font-size: 0.75rem; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; background: #f59e0b; color: #0f172a; padding: 0.2rem 0.5rem; border-radius: 4px; }
    h1 { margin: 0.5rem 0 0.25rem; font-size: 1.5rem; }
    h2 { margin: 0 0 0.75rem; font-size: 1.1rem; color: #f8fafc; }
    .muted { color: #94a3b8; font-size: 0.9rem; }
    .summary { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 0.75rem; margin-top: 0.75rem; }
    .kv { background: #0f172a; border: 1px solid #334155; border-radius: 8px; padding: 0.75rem; }
    .kv-label { font-size: 0.75rem; color: #94a3b8; text-transform: uppercase; }
    .kv-val { margin-top: 0.25rem; font-weight: 600; word-break: break-all; }
    .amount { font-size: 1.4rem; color: #34d399; }
    .actions { display: flex; flex-wrap: wrap; gap: 0.65rem; }
    button { border: 0; border-radius: 6px; padding: 0.6rem 1rem; font-size: 0.95rem; font-weight: 600; cursor: pointer; }
    .btn-success { background: #10b981; color: #052e16; }
    .btn-fail { background: #ef4444; color: #fff; }
    .btn-slow { background: #3b82f6; color: #fff; }
    .btn-chaos { background: #f59e0b; color: #0f172a; }
    .btn-secondary { background: #334155; color: #e2e8f0; border: 1px solid #475569; }
    .return-link { display: inline-block; margin-top: 0.75rem; color: #93c5fd; text-decoration: underline; }
    .table-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 0.85rem; }
    th, td { text-align: left; padding: 0.5rem; border-bottom: 1px solid #334155; white-space: nowrap; }
    th { color: #94a3b8; font-weight: 600; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.82rem; }
  </style>
</head>
<body>
  <main class="wrap">
    <section class="card">
      <span class="badge">Test / Mock Provider</span>
      <h1>DropVault Mock Payment Provider</h1>
      <p class="muted">Simulated checkout gateway. Purchases are confirmed only when a signed webhook reaches DropVault.</p>
      <div class="summary">
        <div class="kv">
          <div class="kv-label">Amount</div>
          <div class="kv-val amount">${escapeHtml(amountUsd)}</div>
        </div>
        <div class="kv">
          <div class="kv-label">Payment ID</div>
          <div class="kv-val"><code>${escapeHtml(params.paymentId)}</code></div>
        </div>
        <div class="kv">
          <div class="kv-label">Order ID</div>
          <div class="kv-val"><code>${escapeHtml(params.orderId)}</code></div>
        </div>
        <div class="kv">
          <div class="kv-label">Reservation Expires</div>
          <div class="kv-val"><code>${escapeHtml(params.expiresAt)}</code></div>
        </div>
      </div>
    </section>

    <section class="card">
      <h2>Checkout Actions</h2>
      <form method="post" action="/pay/action">
        ${hiddenInputs}
        <div class="actions">
          <button type="submit" name="action" value="succeed" class="btn-success">Succeed &amp; Return</button>
          <button type="submit" name="action" value="fail" class="btn-fail">Fail &amp; Return</button>
          <button type="submit" name="action" value="slow" class="btn-slow">Slow Succeed (3s delay) &amp; Return</button>
          <button type="submit" name="action" value="chaos" class="btn-chaos">Chaos Script (Stay Here)</button>
        </div>
      </form>
      <h2 style="margin-top: 1.25rem;">Manual Webhook Triggers (Stay Here)</h2>
      <form method="post" action="/pay/action">
        ${hiddenInputs}
        <div class="actions">
          <button type="submit" name="action" value="stay_succeed" class="btn-secondary">Send Succeeded</button>
          <button type="submit" name="action" value="stay_fail" class="btn-secondary">Send Failed</button>
          <button type="submit" name="action" value="stay_tampered" class="btn-secondary">Send Tampered</button>
        </div>
      </form>
      <a class="return-link" href="${escapeHtml(params.returnUrl)}">Return to DropVault without paying</a>
    </section>

    <section class="card">
      <h2>Webhook Delivery Log</h2>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Time</th>
              <th>Event ID</th>
              <th>Type</th>
              <th>Tampered</th>
              <th>HTTP</th>
              <th>API Result</th>
              <th>Duration</th>
              <th>Request ID</th>
            </tr>
          </thead>
          <tbody>
            ${deliveryRows}
          </tbody>
        </table>
      </div>
    </section>
  </main>
</body>
</html>`;
}

export function registerPayRoutes(
  app: FastifyInstance,
  deps: {
    config: PaymentsMockConfig;
    store: MockStore;
    dispatcher: WebhookDispatcher;
  },
): void {
  const { config, store, dispatcher } = deps;

  app.register(async (scoped) => {
    scoped.addContentTypeParser(
      'application/x-www-form-urlencoded',
      { parseAs: 'string' },
      (_req, body, done) => {
        try {
          const raw = typeof body === 'string' ? body : body.toString('utf8');
          const searchParams = new URLSearchParams(raw);
          done(null, Object.fromEntries(searchParams.entries()));
        } catch (err) {
          const parseErr = Object.assign(new Error((err as Error).message), { statusCode: 400 });
          done(parseErr, undefined);
        }
      },
    );

    scoped.get('/pay', async (req, reply) => {
      reply.header('Cache-Control', 'no-store');
      reply.header('Referrer-Policy', 'no-referrer');
      reply.header('Content-Type', 'text/html; charset=utf-8');

      const parsed = PayParamsSchema.safeParse(req.query);
      if (!parsed.success || !verifyCheckoutPayParams(config.WEBHOOK_SECRET, parsed.data)) {
        return reply.code(400).send(renderInvalidLinkHtml());
      }

      const deliveries = store.getDeliveries(parsed.data.paymentId);
      return reply.code(200).send(renderPayHtml(parsed.data, deliveries));
    });

    scoped.post('/pay/action', async (req, reply) => {
      reply.header('Cache-Control', 'no-store');
      reply.header('Referrer-Policy', 'no-referrer');

      const parsed = PayActionSchema.safeParse(req.body);
      if (!parsed.success || !verifyCheckoutPayParams(config.WEBHOOK_SECRET, parsed.data)) {
        reply.header('Content-Type', 'text/html; charset=utf-8');
        return reply.code(400).send(renderInvalidLinkHtml());
      }

      const params = parsed.data;
      const requestId = params.requestId ?? req.id;
      const selfPayUrl = buildSelfPayUrl(params);

      switch (params.action) {
        case 'succeed': {
          await dispatcher.runScriptSync({
            paymentId: params.paymentId,
            amountCents: params.amountCents,
            requestId,
            script: [
              {
                type: WebhookEventType.PAYMENT_SUCCEEDED,
                delayMs: 0,
                tamperSignature: false,
              },
            ],
          });
          return reply.redirect(params.returnUrl, 303);
        }

        case 'fail': {
          await dispatcher.runScriptSync({
            paymentId: params.paymentId,
            amountCents: params.amountCents,
            requestId,
            script: [
              {
                type: WebhookEventType.PAYMENT_FAILED,
                delayMs: 0,
                tamperSignature: false,
              },
            ],
          });
          return reply.redirect(params.returnUrl, 303);
        }

        case 'slow': {
          dispatcher.runScriptAsync({
            paymentId: params.paymentId,
            amountCents: params.amountCents,
            requestId,
            script: [
              {
                type: WebhookEventType.PAYMENT_SUCCEEDED,
                delayMs: params.slowDelayMs ?? 3000,
                tamperSignature: false,
              },
            ],
          });
          return reply.redirect(params.returnUrl, 303);
        }

        case 'chaos': {
          const dupEventId = `evt_chaos_${randomUUID()}`;
          await dispatcher.runScriptSync({
            paymentId: params.paymentId,
            amountCents: params.amountCents,
            requestId,
            script: [
              {
                type: WebhookEventType.PAYMENT_SUCCEEDED,
                eventId: dupEventId,
                delayMs: 0,
                tamperSignature: false,
                parallelGroup: 'dup',
              },
              {
                type: WebhookEventType.PAYMENT_SUCCEEDED,
                eventId: dupEventId,
                delayMs: 0,
                tamperSignature: false,
                parallelGroup: 'dup',
              },
              {
                type: WebhookEventType.PAYMENT_SUCCEEDED,
                eventId: dupEventId,
                delayMs: 0,
                tamperSignature: false,
              },
              {
                type: WebhookEventType.PAYMENT_FAILED,
                delayMs: 0,
                tamperSignature: false,
              },
              {
                type: WebhookEventType.PAYMENT_SUCCEEDED,
                delayMs: 0,
                tamperSignature: true,
              },
            ],
          });
          return reply.redirect(selfPayUrl, 303);
        }

        case 'stay_succeed': {
          await dispatcher.runScriptSync({
            paymentId: params.paymentId,
            amountCents: params.amountCents,
            requestId,
            script: [
              {
                type: WebhookEventType.PAYMENT_SUCCEEDED,
                delayMs: 0,
                tamperSignature: false,
              },
            ],
          });
          return reply.redirect(selfPayUrl, 303);
        }

        case 'stay_fail': {
          await dispatcher.runScriptSync({
            paymentId: params.paymentId,
            amountCents: params.amountCents,
            requestId,
            script: [
              {
                type: WebhookEventType.PAYMENT_FAILED,
                delayMs: 0,
                tamperSignature: false,
              },
            ],
          });
          return reply.redirect(selfPayUrl, 303);
        }

        case 'stay_tampered': {
          await dispatcher.runScriptSync({
            paymentId: params.paymentId,
            amountCents: params.amountCents,
            requestId,
            script: [
              {
                type: WebhookEventType.PAYMENT_SUCCEEDED,
                delayMs: 0,
                tamperSignature: true,
              },
            ],
          });
          return reply.redirect(selfPayUrl, 303);
        }
      }
    });
  });
}
