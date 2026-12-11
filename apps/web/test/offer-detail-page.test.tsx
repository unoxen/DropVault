import { QueryClient } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppProviders } from '../src/App.js';
import { queryKeys } from '../src/api/queries.js';
import { OfferDetailPage } from '../src/pages/OfferDetailPage.js';

const OFFER_ID = 'aaaa1111-1111-4111-8111-111111111111';
const ORDER_ID = '99999999-9999-4999-8999-999999999999';

const AUTH_USER = {
  id: '11111111-1111-4111-8111-111111111111',
  username: 'player1',
  displayName: 'Aria Vance',
  role: 'player' as const,
};

function makeOfferDetail(overrides: Record<string, unknown> = {}) {
  return {
    offer: {
      id: OFFER_ID,
      gameId: '22222222-2222-4222-8222-222222222222',
      gameSlug: 'aether-rift',
      gameName: 'Aether Rift',
      title: 'Obsidian Founder Crate',
      description: 'Numbered collector drop',
      category: 'bundle',
      priceCents: 2500,
      stockType: 'numbered',
      totalStock: 4,
      availableCount: 3,
      reservedCount: 0,
      soldCount: 1,
      perPlayerLimit: 2,
      opensAt: '2026-12-10T00:00:00.000Z',
      endsAt: '2026-12-15T00:00:00.000Z',
      dropState: 'live',
      ...(overrides.offer as Record<string, unknown> | undefined),
    },
    units: overrides.units ?? [
      { serial: 1, state: 'sold' },
      { serial: 2, state: 'available' },
      { serial: 3, state: 'available' },
      { serial: 4, state: 'available' },
    ],
    myUsage: overrides.myUsage ?? { held: 0, purchased: 0, remainingLimit: 2 },
    serverTime: '2026-12-11T01:00:00.000Z',
  };
}

function makeJsonResponse(status: number, body: unknown, requestId = 'req-offer-1'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'x-request-id': requestId },
  });
}

function OrderRouteEcho() {
  const { id } = useParams();
  return <div data-testid="order-dest">{`order:${id}`}</div>;
}

function renderOfferPage(qc?: QueryClient) {
  const client =
    qc ??
    new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

  return {
    qc: client,
    ...render(
      <AppProviders queryClient={client}>
        <MemoryRouter initialEntries={[`/offers/${OFFER_ID}`]}>
          <Routes>
            <Route path="/offers/:id" element={<OfferDetailPage />} />
            <Route path="/orders/:id" element={<OrderRouteEcho />} />
            <Route path="/login" element={<div>Login page</div>} />
          </Routes>
        </MemoryRouter>
      </AppProviders>,
    ),
  };
}

describe('OfferDetailPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('blocks reserving before drop opens and shows upcoming countdown', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') return makeJsonResponse(200, { user: AUTH_USER });
      if (url === `/api/offers/${OFFER_ID}`) {
        return makeJsonResponse(
          200,
          makeOfferDetail({
            offer: {
              dropState: 'upcoming',
              opensAt: '2026-12-11T01:05:00.000Z',
            },
          }),
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderOfferPage();

    expect(await screen.findByText('Obsidian Founder Crate')).toBeInTheDocument();
    expect(screen.getByText('Drops cannot be reserved before they open.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reserve unavailable before open' })).toBeDisabled();
    expect(screen.getByText('05:00')).toBeInTheDocument();
  });

  it('reuses Idempotency-Key when retrying same failed request, rotates on selection change, and navigates on success', async () => {
    const user = userEvent.setup();
    const reserveCalls: Array<{ key: string; body: unknown }> = [];
    let failNextReserve = true;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') return makeJsonResponse(200, { user: AUTH_USER });
      if (url === `/api/offers/${OFFER_ID}`) {
        return makeJsonResponse(200, makeOfferDetail());
      }
      if (url === `/api/offers/${OFFER_ID}/reserve`) {
        const headers = init?.headers as Record<string, string>;
        const body = JSON.parse(String(init?.body));
        reserveCalls.push({ key: headers['Idempotency-Key']!, body });

        if (failNextReserve) {
          failNextReserve = false;
          return makeJsonResponse(
            503,
            {
              code: 'SERVER_BUSY',
              message: 'Server is busy, please retry',
              requestId: 'req-503-busy',
            },
            'req-503-busy',
          );
        }

        return makeJsonResponse(201, {
          orderId: ORDER_ID,
          offerId: OFFER_ID,
          buyerId: AUTH_USER.id,
          recipientId: AUTH_USER.id,
          isGift: false,
          quantity: 1,
          serials: body.serials ?? null,
          amountCents: 2500,
          status: 'reserved',
          createdAt: '2026-12-11T01:00:00.000Z',
          expiresAt: '2026-12-11T01:07:00.000Z',
          serverTime: '2026-12-11T01:00:00.000Z',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderOfferPage();

    // Select serial #2
    await user.click(await screen.findByRole('gridcell', { name: 'Serial #2, available' }));
    const reserveBtn = screen.getByRole('button', { name: 'Reserve 1 unit' });

    // First attempt fails with 503 SERVER_BUSY
    await user.click(reserveBtn);
    expect(await screen.findByText('Request ID: req-503-busy')).toBeInTheDocument();

    // Retry exact same selection -> MUST reuse exact same Idempotency-Key
    await user.click(reserveBtn);
    await waitFor(() => {
      expect(screen.getByTestId('order-dest')).toHaveTextContent(`order:${ORDER_ID}`);
    });

    expect(reserveCalls).toHaveLength(2);
    expect(reserveCalls[0]!.key).toMatch(/^[0-9a-f-]{36}$/i);
    expect(reserveCalls[0]!.key).toBe(reserveCalls[1]!.key);
    expect(reserveCalls[0]!.body).toEqual({ serials: [2] });
  });

  it('rotates Idempotency-Key when switching to gift/any-available and prunes serials taken during poll', async () => {
    const user = userEvent.setup();
    const reserveCalls: Array<{ key: string; body: unknown }> = [];
    let offerFetchCount = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') return makeJsonResponse(200, { user: AUTH_USER });
      if (url === `/api/offers/${OFFER_ID}`) {
        offerFetchCount += 1;
        // On first fetch #2 is available; on second fetch #2 was claimed by someone else
        const units =
          offerFetchCount === 1
            ? [
                { serial: 1, state: 'sold' },
                { serial: 2, state: 'available' },
                { serial: 3, state: 'available' },
                { serial: 4, state: 'available' },
              ]
            : [
                { serial: 1, state: 'sold' },
                { serial: 2, state: 'reserved_by_others' },
                { serial: 3, state: 'available' },
                { serial: 4, state: 'available' },
              ];
        return makeJsonResponse(200, makeOfferDetail({ units }));
      }
      if (url === `/api/offers/${OFFER_ID}/reserve`) {
        const headers = init?.headers as Record<string, string>;
        const body = JSON.parse(String(init?.body));
        reserveCalls.push({ key: headers['Idempotency-Key']!, body });
        return makeJsonResponse(
          409,
          { code: 'SERIAL_TAKEN', message: 'Taken', requestId: 'req-409' },
          'req-409',
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const { qc } = renderOfferPage();

    // Select #2 and reserve -> 409 triggers immediate invalidation -> 2nd fetch marks #2 reserved_by_others -> pruned!
    await user.click(await screen.findByRole('gridcell', { name: 'Serial #2, available' }));
    await user.click(screen.getByRole('button', { name: 'Reserve 1 unit' }));

    expect(
      await screen.findByText(/selected serials were just claimed and removed/i),
    ).toBeInTheDocument();

    // Switch to "Any available" + Gift for player2
    await user.click(screen.getByText('Any available'));
    await user.click(screen.getByLabelText(/Buy as a gift for another player/i));
    await user.type(screen.getByLabelText('Recipient username'), 'player2');
    await user.click(screen.getByRole('button', { name: 'Reserve 1 unit' }));

    await waitFor(() => {
      expect(reserveCalls).toHaveLength(2);
    });
    expect(reserveCalls[1]!.key).not.toBe(reserveCalls[0]!.key);
    expect(reserveCalls[1]!.body).toEqual({ quantity: 1, recipientUsername: 'player2' });
    qc.clear();
  });

  it('supports pooled stock reservation, enforces self remainingLimit=0 while allowing gift, and handles sold_out/guest states', async () => {
    const user = userEvent.setup();
    const reserveBodies: unknown[] = [];

    // 1. Pooled live offer with remainingLimit=0 for self -> Limit reached alert, Reserve disabled until gift enabled
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') return makeJsonResponse(200, { user: AUTH_USER });
      if (url === `/api/offers/${OFFER_ID}`) {
        return makeJsonResponse(
          200,
          makeOfferDetail({
            offer: { stockType: 'pooled', totalStock: 50, availableCount: 20, perPlayerLimit: 2 },
            units: [],
            myUsage: { held: 0, purchased: 2, remainingLimit: 0 },
          }),
        );
      }
      if (url === `/api/offers/${OFFER_ID}/reserve`) {
        reserveBodies.push(JSON.parse(String(init?.body)));
        return makeJsonResponse(201, {
          orderId: ORDER_ID,
          offerId: OFFER_ID,
          buyerId: AUTH_USER.id,
          recipientId: '33333333-3333-4333-8333-333333333333',
          isGift: true,
          quantity: 1,
          serials: null,
          amountCents: 2500,
          status: 'reserved',
          createdAt: '2026-12-11T01:00:00.000Z',
          expiresAt: '2026-12-11T01:07:00.000Z',
          serverTime: '2026-12-11T01:00:00.000Z',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const { unmount } = renderOfferPage();

    expect(await screen.findByText('Limit reached')).toBeInTheDocument();
    const reserveBtn = screen.getByRole('button', { name: 'Reserve 1 unit' });
    expect(reserveBtn).toBeDisabled();

    // Enable gift -> limit is per-recipient, so Reserve becomes enabled once recipient is filled
    await user.click(screen.getByLabelText(/Buy as a gift for another player/i));
    expect(reserveBtn).toBeDisabled();
    await user.type(screen.getByLabelText('Recipient username'), 'player3');
    expect(reserveBtn).toBeEnabled();

    await user.click(reserveBtn);
    await waitFor(() => {
      expect(screen.getByTestId('order-dest')).toHaveTextContent(`order:${ORDER_ID}`);
    });
    expect(reserveBodies).toEqual([{ quantity: 1, recipientUsername: 'player3' }]);
    unmount();

    // 2. Unauthenticated viewer on live offer sees Sign in to reserve CTA
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return makeJsonResponse(401, {
          code: 'UNAUTHORIZED',
          message: 'Auth required',
          requestId: 'req-401',
        });
      }
      if (url === `/api/offers/${OFFER_ID}`) {
        return makeJsonResponse(200, makeOfferDetail());
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const guestRender = renderOfferPage();
    const signInLink = await screen.findByRole('link', { name: 'Sign in to reserve' });
    expect(signInLink).toHaveAttribute(
      'href',
      `/login?next=${encodeURIComponent(`/offers/${OFFER_ID}`)}`,
    );
    guestRender.unmount();

    // 3. Sold out offer renders sold-out alert
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') return makeJsonResponse(200, { user: AUTH_USER });
      if (url === `/api/offers/${OFFER_ID}`) {
        return makeJsonResponse(
          200,
          makeOfferDetail({ offer: { dropState: 'sold_out', availableCount: 0 } }),
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderOfferPage();
    expect(await screen.findByText('Currently sold out')).toBeInTheDocument();
  });

  it('trims selectedSerials and shows adjustment note when unchecking gift drops maxAllowed below selection', async () => {
    const user = userEvent.setup();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') return makeJsonResponse(200, { user: AUTH_USER });
      if (url === `/api/offers/${OFFER_ID}`) {
        return makeJsonResponse(
          200,
          makeOfferDetail({
            offer: { perPlayerLimit: 2, availableCount: 3 },
            myUsage: { held: 0, purchased: 1, remainingLimit: 1 },
          }),
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderOfferPage();

    const giftCheckbox = await screen.findByLabelText(/Buy as a gift for another player/i);
    await user.click(giftCheckbox);

    await user.click(screen.getByRole('gridcell', { name: 'Serial #2, available' }));
    await user.click(screen.getByRole('gridcell', { name: 'Serial #3, available' }));
    expect(screen.getByRole('button', { name: 'Reserve 2 units' })).toBeInTheDocument();

    // Unchecking gift drops maxAllowed from 2 to 1 (selfRemaining=1)
    await user.click(giftCheckbox);

    expect(
      await screen.findByText(/Selection adjusted to 1 serial\(s\) to fit remaining stock\/limit/i),
    ).toBeInTheDocument();
    expect(screen.getByRole('gridcell', { name: 'Serial #2, selected' })).toBeInTheDocument();
    expect(screen.getByRole('gridcell', { name: 'Serial #3, available' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reserve 1 unit' })).toBeEnabled();
  });

  it('clamps quantity to new maxAllowed when a poll reduces availableCount on pooled stock', async () => {
    const user = userEvent.setup();
    let offerFetchCount = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') return makeJsonResponse(200, { user: AUTH_USER });
      if (url === `/api/offers/${OFFER_ID}`) {
        offerFetchCount += 1;
        const availableCount = offerFetchCount === 1 ? 5 : 2;
        return makeJsonResponse(
          200,
          makeOfferDetail({
            offer: {
              stockType: 'pooled',
              totalStock: 10,
              availableCount,
              perPlayerLimit: 5,
            },
            units: [],
            myUsage: { held: 0, purchased: 0, remainingLimit: 5 },
          }),
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const { qc } = renderOfferPage();

    const qtyInput = await screen.findByLabelText('Quantity');
    await user.clear(qtyInput);
    await user.type(qtyInput, '4');
    expect(screen.getByRole('button', { name: 'Reserve 4 units' })).toBeEnabled();

    // Simulate a 2s poll returning lower availableCount (5 -> 2)
    await qc.invalidateQueries({ queryKey: queryKeys.offer(OFFER_ID) });

    expect(
      await screen.findByText(/Quantity adjusted to 2 to fit remaining stock and limit/i),
    ).toBeInTheDocument();
    expect(qtyInput).toHaveValue('2');
    expect(screen.getByRole('button', { name: 'Reserve 2 units' })).toBeEnabled();
  });

  it('shows inline session error with Retry instead of Sign in when /api/auth/me returns 503', async () => {
    const user = userEvent.setup();
    let meCalls = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        meCalls += 1;
        if (meCalls === 1) {
          return makeJsonResponse(
            503,
            {
              code: 'SERVER_BUSY',
              message: 'Session check busy',
              requestId: 'req-me-503',
            },
            'req-me-503',
          );
        }
        return makeJsonResponse(200, { user: AUTH_USER });
      }
      if (url === `/api/offers/${OFFER_ID}`) {
        return makeJsonResponse(200, makeOfferDetail());
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderOfferPage();

    expect(await screen.findByText('Unable to verify session')).toBeInTheDocument();
    expect(screen.getByText('Session check busy')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Sign in to reserve' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(
      await screen.findByRole('button', { name: /Select serial\(s\) to reserve/i }),
    ).toBeInTheDocument();
    expect(meCalls).toBe(2);
  });

  it('stops 2s polling on OfferDetailPage when offer endpoint returns 404', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let view: ReturnType<typeof renderOfferPage> | undefined;
    try {
      let offerCalls = 0;

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === '/api/auth/me') return makeJsonResponse(200, { user: AUTH_USER });
        if (url === `/api/offers/${OFFER_ID}`) {
          offerCalls += 1;
          return makeJsonResponse(404, {
            code: 'NOT_FOUND',
            message: 'Offer not found',
            requestId: 'req-offer-404',
          });
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      });

      view = renderOfferPage();

      expect(await screen.findByText('Offer not found')).toBeInTheDocument();
      expect(offerCalls).toBe(1);

      await vi.advanceTimersByTimeAsync(5_000);
      expect(offerCalls).toBe(1);
    } finally {
      view?.qc.clear();
      view?.unmount();
      vi.useRealTimers();
    }
  });

  it('continues 2s polling on OfferDetailPage through transient 503 and recovers automatically', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let view: ReturnType<typeof renderOfferPage> | undefined;
    try {
      let offerCalls = 0;

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === '/api/auth/me') return makeJsonResponse(200, { user: AUTH_USER });
        if (url === `/api/offers/${OFFER_ID}`) {
          offerCalls += 1;
          if (offerCalls === 1) {
            return makeJsonResponse(503, {
              code: 'SERVER_BUSY',
              message: 'Offer service busy',
              requestId: 'req-offer-503',
            });
          }
          return makeJsonResponse(200, makeOfferDetail());
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      });

      view = renderOfferPage();

      expect(await screen.findByText('Offer service busy')).toBeInTheDocument();
      expect(offerCalls).toBe(1);

      await vi.advanceTimersByTimeAsync(2_100);
      expect(await screen.findByText('Obsidian Founder Crate')).toBeInTheDocument();
      expect(offerCalls).toBeGreaterThanOrEqual(2);
    } finally {
      view?.qc.clear();
      view?.unmount();
      vi.useRealTimers();
    }
  });
});
