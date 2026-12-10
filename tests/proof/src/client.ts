import { randomBytes, randomUUID } from 'node:crypto';
import {
  AdminOrdersResponse,
  AuthResponse,
  CheckoutResponse,
  CreateOfferRequest,
  ErrorBody,
  GamesResponse,
  HealthResponse,
  MyOrdersResponse,
  OfferDetailResponse,
  OfferInvariantsResponse,
  OfferStockResponse,
  OfferSummaryDto,
  OrderDetailResponse,
  ReserveOrderResponse,
  SimulatePaymentRequest,
  SimulatePaymentSyncResponse,
  TestClockAdvanceResponse,
  TestClockResponse,
  TestCreatePlayersResponse,
  type GameDto,
  type OrderStatus,
  type PayStatus,
  type ReserveOfferRequest,
} from '@dropvault/shared';
import type { z } from 'zod';
import type { ProofEnv } from './env.js';

export interface HttpResponse<T> {
  status: number;
  headers: Headers;
  body: T;
  rawText: string;
}

export type ReserveAttemptResult =
  | { ok: true; status: 200 | 201; data: ReserveOrderResponse }
  | { ok: false; status: number; error: ErrorBody | null; rawText: string };

export type CheckoutAttemptResult =
  | { ok: true; status: 200 | 201; data: CheckoutResponse }
  | { ok: false; status: number; error: ErrorBody | null; rawText: string };

export interface AdminOrdersQueryParams {
  offerId?: string;
  status?: OrderStatus;
  paymentStatus?: PayStatus;
  page?: number;
  pageSize?: number;
}

export interface AdminClient {
  createDrop(input: z.input<typeof CreateOfferRequest>): Promise<OfferSummaryDto>;
  stock(offerId: string): Promise<OfferStockResponse>;
  orders(query?: AdminOrdersQueryParams): Promise<AdminOrdersResponse>;
}

export interface PlayerClient {
  id: string;
  username: string;
  displayName: string;
  cookie: string;
  reserve(
    offerId: string,
    body: ReserveOfferRequest,
    options?: { idempotencyKey?: string },
  ): Promise<ReserveAttemptResult>;
  checkout(orderId: string): Promise<CheckoutAttemptResult>;
  getOffer(offerId: string): Promise<OfferDetailResponse>;
  getOrder(orderId: string): Promise<OrderDetailResponse>;
  myOrders(): Promise<MyOrdersResponse>;
}

export interface ProofClients {
  api: {
    health(): Promise<HealthResponse>;
    getFirstGame(): Promise<GameDto>;
    loginAdmin(): Promise<AdminClient>;
    test: {
      clock(): Promise<TestClockResponse>;
      advanceClock(ms: number): Promise<TestClockAdvanceResponse>;
      resetClock(): Promise<TestClockResponse>;
      createPlayers(count: number, prefix?: string): Promise<PlayerClient[]>;
      invariants(offerId: string): Promise<OfferInvariantsResponse>;
    };
  };
  payments: {
    simulateSync(
      req: Omit<z.input<typeof SimulatePaymentRequest>, 'mode'>,
    ): Promise<SimulatePaymentSyncResponse>;
  };
}

export function assertNo5xx(res: { status: number; rawText?: string }, context: string): void {
  if (res.status >= 500) {
    const snippet = res.rawText ? ` — ${res.rawText.slice(0, 300)}` : '';
    throw new Error(`${context} failed with HTTP ${res.status}${snippet}`);
  }
}

export function extractSessionCookie(res: Response): string {
  const cookies = res.headers.getSetCookie();
  for (const header of cookies) {
    const pair = header.split(';', 1)[0]?.trim();
    if (pair && pair.startsWith('dv_session=')) {
      return pair;
    }
  }
  throw new Error('Response did not include dv_session Set-Cookie header');
}

export function liveDropWindow(nowMs: number): { opensAt: string; endsAt: string } {
  return {
    opensAt: new Date(nowMs - 1_000).toISOString(),
    endsAt: new Date(nowMs + 3_600_000).toISOString(),
  };
}

export function makeRunTag(): string {
  return randomBytes(3).toString('hex');
}

function tryParseJson(rawText: string): unknown {
  if (!rawText) return null;
  try {
    return JSON.parse(rawText) as unknown;
  } catch {
    return null;
  }
}

function parseErrorBody(rawText: string): ErrorBody | null {
  const parsed = ErrorBody.safeParse(tryParseJson(rawText));
  return parsed.success ? parsed.data : null;
}

async function fetchJson(url: string, init: RequestInit): Promise<HttpResponse<unknown>> {
  const res = await fetch(url, init);
  const rawText = await res.text();
  return {
    status: res.status,
    headers: res.headers,
    body: tryParseJson(rawText),
    rawText,
  };
}

async function fetchChecked<T>(
  url: string,
  init: RequestInit,
  expectedStatus: number,
  schema: { parse: (input: unknown) => T },
  context: string,
): Promise<HttpResponse<T>> {
  const res = await fetch(url, init);
  const rawText = await res.text();
  assertNo5xx({ status: res.status, rawText }, context);
  if (res.status !== expectedStatus) {
    throw new Error(
      `${context} expected HTTP ${expectedStatus}, got ${res.status}: ${rawText.slice(0, 300)}`,
    );
  }
  const parsedJson = tryParseJson(rawText);
  return {
    status: res.status,
    headers: res.headers,
    body: schema.parse(parsedJson),
    rawText,
  };
}

function buildPlayerClient(
  apiBase: string,
  dto: { id: string; username: string; displayName: string; cookie: string },
): PlayerClient {
  return {
    id: dto.id,
    username: dto.username,
    displayName: dto.displayName,
    cookie: dto.cookie,
    async reserve(offerId, body, options) {
      const idempotencyKey = options?.idempotencyKey ?? randomUUID();
      const res = await fetchJson(`${apiBase}/api/offers/${offerId}/reserve`, {
        method: 'POST',
        headers: {
          cookie: dto.cookie,
          'content-type': 'application/json',
          'idempotency-key': idempotencyKey,
        },
        body: JSON.stringify(body),
      });
      if (res.status === 200 || res.status === 201) {
        return {
          ok: true,
          status: res.status,
          data: ReserveOrderResponse.parse(res.body),
        };
      }
      return {
        ok: false,
        status: res.status,
        error: parseErrorBody(res.rawText),
        rawText: res.rawText,
      };
    },
    async checkout(orderId) {
      const res = await fetchJson(`${apiBase}/api/orders/${orderId}/checkout`, {
        method: 'POST',
        headers: {
          cookie: dto.cookie,
        },
      });
      if (res.status === 200 || res.status === 201) {
        return {
          ok: true,
          status: res.status,
          data: CheckoutResponse.parse(res.body),
        };
      }
      return {
        ok: false,
        status: res.status,
        error: parseErrorBody(res.rawText),
        rawText: res.rawText,
      };
    },
    async getOffer(offerId) {
      const res = await fetchChecked(
        `${apiBase}/api/offers/${offerId}`,
        { headers: { cookie: dto.cookie } },
        200,
        OfferDetailResponse,
        `GET /api/offers/${offerId}`,
      );
      return res.body;
    },
    async getOrder(orderId) {
      const res = await fetchChecked(
        `${apiBase}/api/orders/${orderId}`,
        { headers: { cookie: dto.cookie } },
        200,
        OrderDetailResponse,
        `GET /api/orders/${orderId}`,
      );
      return res.body;
    },
    async myOrders() {
      const res = await fetchChecked(
        `${apiBase}/api/orders`,
        { headers: { cookie: dto.cookie } },
        200,
        MyOrdersResponse,
        'GET /api/orders',
      );
      return res.body;
    },
  };
}

export function createProofClients(env: ProofEnv): ProofClients {
  const apiBase = env.API_URL.replace(/\/+$/, '');
  const paymentsBase = env.PAYMENTS_URL.replace(/\/+$/, '');

  return {
    api: {
      async health() {
        const res = await fetchChecked(
          `${apiBase}/api/health`,
          {},
          200,
          HealthResponse,
          'GET /api/health',
        );
        return res.body;
      },
      async getFirstGame() {
        const res = await fetchChecked(
          `${apiBase}/api/games`,
          {},
          200,
          GamesResponse,
          'GET /api/games',
        );
        const first = res.body.games[0];
        if (!first) {
          throw new Error('GET /api/games returned no games; expected seeded games');
        }
        return first;
      },
      async loginAdmin() {
        const res = await fetch(`${apiBase}/api/auth/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            username: env.ADMIN_USERNAME,
            password: env.ADMIN_PASSWORD,
          }),
        });
        const rawText = await res.text();
        assertNo5xx({ status: res.status, rawText }, 'POST /api/auth/login');
        if (res.status !== 200) {
          throw new Error(`Admin login failed with HTTP ${res.status}: ${rawText.slice(0, 300)}`);
        }
        AuthResponse.parse(tryParseJson(rawText));
        const cookie = extractSessionCookie(res);

        return {
          async createDrop(input) {
            const dropRes = await fetchChecked(
              `${apiBase}/api/admin/offers`,
              {
                method: 'POST',
                headers: {
                  cookie,
                  'content-type': 'application/json',
                },
                body: JSON.stringify(input),
              },
              201,
              OfferSummaryDto,
              'POST /api/admin/offers',
            );
            return dropRes.body;
          },
          async stock(offerId) {
            const stockRes = await fetchChecked(
              `${apiBase}/api/admin/offers/${offerId}/stock`,
              { headers: { cookie } },
              200,
              OfferStockResponse,
              `GET /api/admin/offers/${offerId}/stock`,
            );
            return stockRes.body;
          },
          async orders(query) {
            const params = new URLSearchParams();
            if (query?.offerId !== undefined) params.set('offerId', query.offerId);
            if (query?.status !== undefined) params.set('status', query.status);
            if (query?.paymentStatus !== undefined) {
              params.set('paymentStatus', query.paymentStatus);
            }
            if (query?.page !== undefined) params.set('page', String(query.page));
            if (query?.pageSize !== undefined) params.set('pageSize', String(query.pageSize));
            const qs = params.toString();
            const url = qs ? `${apiBase}/api/admin/orders?${qs}` : `${apiBase}/api/admin/orders`;
            const ordersRes = await fetchChecked(
              url,
              { headers: { cookie } },
              200,
              AdminOrdersResponse,
              'GET /api/admin/orders',
            );
            return ordersRes.body;
          },
        };
      },
      test: {
        async clock() {
          const res = await fetchChecked(
            `${apiBase}/__test/clock`,
            { headers: { 'x-test-token': env.TEST_CONTROL_TOKEN } },
            200,
            TestClockResponse,
            'GET /__test/clock',
          );
          return res.body;
        },
        async advanceClock(ms) {
          const res = await fetchChecked(
            `${apiBase}/__test/clock/advance`,
            {
              method: 'POST',
              headers: {
                'x-test-token': env.TEST_CONTROL_TOKEN,
                'content-type': 'application/json',
              },
              body: JSON.stringify({ ms }),
            },
            200,
            TestClockAdvanceResponse,
            'POST /__test/clock/advance',
          );
          return res.body;
        },
        async resetClock() {
          const res = await fetchChecked(
            `${apiBase}/__test/clock/reset`,
            {
              method: 'POST',
              headers: { 'x-test-token': env.TEST_CONTROL_TOKEN },
            },
            200,
            TestClockResponse,
            'POST /__test/clock/reset',
          );
          return res.body;
        },
        async createPlayers(count, prefix) {
          const res = await fetchChecked(
            `${apiBase}/__test/players`,
            {
              method: 'POST',
              headers: {
                'x-test-token': env.TEST_CONTROL_TOKEN,
                'content-type': 'application/json',
              },
              body: JSON.stringify(prefix ? { count, prefix } : { count }),
            },
            201,
            TestCreatePlayersResponse,
            'POST /__test/players',
          );
          return res.body.players.map((p) => buildPlayerClient(apiBase, p));
        },
        async invariants(offerId) {
          const res = await fetchChecked(
            `${apiBase}/__test/invariants/${offerId}`,
            { headers: { 'x-test-token': env.TEST_CONTROL_TOKEN } },
            200,
            OfferInvariantsResponse,
            `GET /__test/invariants/${offerId}`,
          );
          return res.body;
        },
      },
    },
    payments: {
      async simulateSync(req) {
        const res = await fetchChecked(
          `${paymentsBase}/simulate`,
          {
            method: 'POST',
            headers: {
              'x-api-key': env.PROVIDER_API_KEY,
              'content-type': 'application/json',
            },
            body: JSON.stringify({ ...req, mode: 'sync' }),
          },
          200,
          SimulatePaymentSyncResponse,
          'POST /simulate',
        );
        return res.body;
      },
    },
  };
}
