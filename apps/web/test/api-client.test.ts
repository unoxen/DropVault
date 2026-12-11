import {
  Category,
  CatalogSort,
  DropState,
  ErrorCode,
  OrderStatus,
  PayStatus,
  StockType,
} from '@dropvault/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  createApiClient,
  serializeAdminOrdersQuery,
  type FetchLike,
} from '../src/api/client.js';

describe('ApiClient', () => {
  it('parses ErrorBody into ApiError with status, code, message, and requestId', async () => {
    const fetchStub: FetchLike = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          code: ErrorCode.SERIAL_TAKEN,
          message: 'One or more requested serials are no longer available',
          requestId: 'req-uuid-001',
        }),
        {
          status: 409,
          headers: {
            'content-type': 'application/json',
            'x-request-id': 'req-uuid-001',
          },
        },
      );
    });

    const client = createApiClient(fetchStub);
    await expect(
      client.reserveOffer('offer-1', { serials: [7] }, 'idem-key-1'),
    ).rejects.toMatchObject({
      name: 'ApiError',
      status: 409,
      code: ErrorCode.SERIAL_TAKEN,
      message: 'One or more requested serials are no longer available',
      requestId: 'req-uuid-001',
    });
  });

  it('falls back to x-request-id header when error body is not valid JSON ErrorBody', async () => {
    const fetchStub: FetchLike = vi.fn(async () => {
      return new Response('<html>502 Bad Gateway</html>', {
        status: 502,
        headers: {
          'content-type': 'text/html',
          'x-request-id': 'hdr-req-502',
        },
      });
    });

    const client = createApiClient(fetchStub);
    await expect(client.getHealth()).rejects.toMatchObject({
      status: 502,
      code: 'UNEXPECTED_ERROR',
      requestId: 'hdr-req-502',
    });
  });

  it('maps network errors to ApiError with NETWORK_ERROR', async () => {
    const fetchStub: FetchLike = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });

    const client = createApiClient(fetchStub);
    try {
      await client.getGames();
      expect.unreachable('Expected ApiError');
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      const apiErr = err as ApiError;
      expect(apiErr.code).toBe('NETWORK_ERROR');
      expect(apiErr.status).toBe(0);
      expect(apiErr.requestId).toBeNull();
    }
  });

  it('returns null from getMe on 401 and throws on 500', async () => {
    const fetch401: FetchLike = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          code: ErrorCode.UNAUTHORIZED,
          message: 'Authentication required',
          requestId: 'req-401',
        }),
        { status: 401, headers: { 'content-type': 'application/json' } },
      );
    });

    await expect(createApiClient(fetch401).getMe()).resolves.toBeNull();

    const fetch500: FetchLike = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          code: ErrorCode.INTERNAL,
          message: 'Internal error',
          requestId: 'req-500',
        }),
        { status: 500, headers: { 'content-type': 'application/json' } },
      );
    });

    await expect(createApiClient(fetch500).getMe()).rejects.toMatchObject({
      status: 500,
      code: ErrorCode.INTERNAL,
      requestId: 'req-500',
    });
  });

  it('serializes catalog query params cleanly including game slugs, minPriceCents=0, and ISO range', async () => {
    const fetchSpy = vi.fn<FetchLike>(async () => {
      return new Response(
        JSON.stringify({
          items: [],
          total: 0,
          page: 2,
          pageSize: 24,
          serverTime: '2026-12-10T10:00:00.000Z',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    const client = createApiClient(fetchSpy);
    await client.getOffers({
      q: '  dragon  ',
      game: ['aether-rift', 'chrono-forge'],
      category: [Category.SKIN, Category.BUNDLE],
      state: [DropState.LIVE, DropState.UPCOMING],
      minPriceCents: 0,
      maxPriceCents: 2500,
      opensFrom: '2026-12-10T00:00:00.000Z',
      opensTo: '2026-12-12T23:59:00.000Z',
      sort: CatalogSort.PRICE_ASC,
      page: 2,
      pageSize: 24,
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const calledUrl = String(fetchSpy.mock.calls[0]![0]);
    const url = new URL(calledUrl, 'http://localhost:8080');
    expect(url.pathname).toBe('/api/offers');
    expect(url.searchParams.get('q')).toBe('dragon');
    expect(url.searchParams.get('game')).toBe('aether-rift,chrono-forge');
    expect(url.searchParams.get('category')).toBe('skin,bundle');
    expect(url.searchParams.get('state')).toBe('live,upcoming');
    expect(url.searchParams.get('minPriceCents')).toBe('0');
    expect(url.searchParams.get('maxPriceCents')).toBe('2500');
    expect(url.searchParams.get('opensFrom')).toBe('2026-12-10T00:00:00.000Z');
    expect(url.searchParams.get('opensTo')).toBe('2026-12-12T23:59:00.000Z');
    expect(url.searchParams.get('sort')).toBe('price_asc');
    expect(url.searchParams.get('page')).toBe('2');
    expect(url.searchParams.get('pageSize')).toBe('24');
  });

  it('sends Idempotency-Key header on reserveOffer and validates response schema', async () => {
    const fetchSpy = vi.fn<FetchLike>(async () => {
      return new Response(
        JSON.stringify({
          orderId: '11111111-1111-4111-8111-111111111111',
          offerId: '22222222-2222-4222-8222-222222222222',
          buyerId: '33333333-3333-4333-8333-333333333333',
          recipientId: '33333333-3333-4333-8333-333333333333',
          isGift: false,
          quantity: 1,
          serials: [5],
          amountCents: 1500,
          status: 'reserved',
          createdAt: '2026-12-10T10:00:00.000Z',
          expiresAt: '2026-12-10T10:07:00.000Z',
          serverTime: '2026-12-10T10:00:00.000Z',
        }),
        { status: 201, headers: { 'content-type': 'application/json' } },
      );
    });

    const client = createApiClient(fetchSpy);
    const res = await client.reserveOffer(
      '22222222-2222-4222-8222-222222222222',
      { serials: [5] },
      '44444444-4444-4444-8444-444444444444',
    );
    expect(res.serials).toEqual([5]);

    const init = fetchSpy.mock.calls[0]![1]!;
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('same-origin');
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toBe(
      '44444444-4444-4444-8444-444444444444',
    );
  });

  it('rejects 2xx payloads that fail zod schema validation with UNEXPECTED_ERROR and requestId', async () => {
    const fetchStub: FetchLike = vi.fn(async () => {
      return new Response(JSON.stringify({ status: 'ok', wrongField: true }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'x-request-id': 'req-bad-schema',
        },
      });
    });

    const client = createApiClient(fetchStub);
    await expect(client.getHealth()).rejects.toMatchObject({
      status: 200,
      code: 'UNEXPECTED_ERROR',
      requestId: 'req-bad-schema',
    });
  });

  it('calls createAdminOffer with POST /api/admin/offers and cache: no-store', async () => {
    const offerSummary = {
      id: 'aaaa1111-1111-4111-8111-111111111111',
      gameId: '11111111-1111-4111-8111-111111111111',
      gameSlug: 'aether-rift',
      gameName: 'Aether Rift',
      title: 'Founder Crate',
      description: 'Limited edition',
      category: Category.BUNDLE,
      priceCents: 2500,
      stockType: StockType.NUMBERED,
      totalStock: 10,
      availableCount: 10,
      reservedCount: 0,
      soldCount: 0,
      perPlayerLimit: 2,
      opensAt: '2026-12-11T00:00:00.000Z',
      endsAt: '2026-12-12T00:00:00.000Z',
      dropState: DropState.LIVE,
    };

    const fetchSpy = vi.fn<FetchLike>(async () => {
      return new Response(JSON.stringify(offerSummary), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      });
    });

    const client = createApiClient(fetchSpy);
    const body = {
      gameId: '11111111-1111-4111-8111-111111111111',
      title: 'Founder Crate',
      description: 'Limited edition',
      category: Category.BUNDLE,
      priceCents: 2500,
      stockType: StockType.NUMBERED,
      totalStock: 10,
      perPlayerLimit: 2,
      opensAt: '2026-12-11T00:00:00.000Z',
      endsAt: '2026-12-12T00:00:00.000Z',
    };

    const res = await client.createAdminOffer(body);
    expect(res).toEqual(offerSummary);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('/api/admin/offers');
    expect(init?.method).toBe('POST');
    expect(init?.cache).toBe('no-store');
    expect(JSON.parse(String(init?.body))).toEqual(body);
  });

  it('calls getAdminOfferStock with encoded offerId and cache: no-store', async () => {
    const stockPayload = {
      offerId: 'aaaa1111-1111-4111-8111-111111111111',
      stockType: StockType.NUMBERED,
      total: 10,
      available: 7,
      reserved: 1,
      sold: 2,
      dropState: DropState.LIVE,
      reconcile: { ok: true, diffs: [] },
      serverTime: '2026-12-11T01:00:00.000Z',
    };

    const fetchSpy = vi.fn<FetchLike>(async () => {
      return new Response(JSON.stringify(stockPayload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const client = createApiClient(fetchSpy);
    const res = await client.getAdminOfferStock('aaaa1111-1111-4111-8111-111111111111');
    expect(res).toEqual(stockPayload);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('/api/admin/offers/aaaa1111-1111-4111-8111-111111111111/stock');
    expect(init?.method).toBe('GET');
    expect(init?.cache).toBe('no-store');
  });

  it('serializes admin orders query params omitting empty values and calls GET /api/admin/orders', async () => {
    expect(serializeAdminOrdersQuery({})).toBe('');
    expect(
      serializeAdminOrdersQuery({
        offerId: '  ',
        status: undefined,
        paymentStatus: undefined,
      }),
    ).toBe('');

    const fetchSpy = vi.fn<FetchLike>(async () => {
      return new Response(
        JSON.stringify({
          items: [],
          total: 0,
          page: 2,
          pageSize: 25,
          serverTime: '2026-12-11T01:00:00.000Z',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    const client = createApiClient(fetchSpy);
    await client.getAdminOrders({
      offerId: 'aaaa1111-1111-4111-8111-111111111111',
      status: OrderStatus.CONFIRMED,
      paymentStatus: PayStatus.SUCCEEDED,
      page: 2,
      pageSize: 25,
    });

    const [calledUrl, init] = fetchSpy.mock.calls[0]!;
    const parsed = new URL(String(calledUrl), 'http://localhost:8080');
    expect(parsed.pathname).toBe('/api/admin/orders');
    expect(parsed.searchParams.get('offerId')).toBe('aaaa1111-1111-4111-8111-111111111111');
    expect(parsed.searchParams.get('status')).toBe('confirmed');
    expect(parsed.searchParams.get('paymentStatus')).toBe('succeeded');
    expect(parsed.searchParams.get('page')).toBe('2');
    expect(parsed.searchParams.get('pageSize')).toBe('25');
    expect(init?.cache).toBe('no-store');
  });
});
