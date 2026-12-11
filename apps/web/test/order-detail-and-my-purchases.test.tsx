import { QueryClient } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppProviders } from '../src/App.js';
import { MyPurchasesPage } from '../src/pages/MyPurchasesPage.js';
import { OrderDetailPage } from '../src/pages/OrderDetailPage.js';

const AUTH_USER = {
  id: '11111111-1111-4111-8111-111111111111',
  username: 'player1',
  displayName: 'Aria Vance',
  role: 'player' as const,
};

const ORDER_ID = '99999999-9999-4999-8999-999999999999';
const OFFER_ID = 'aaaa1111-1111-4111-8111-111111111111';

function makeOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: ORDER_ID,
    offerId: OFFER_ID,
    offerTitle: 'Obsidian Founder Crate',
    gameSlug: 'aether-rift',
    gameName: 'Aether Rift',
    stockType: 'numbered',
    quantity: 1,
    serials: [7],
    amountCents: 2500,
    status: 'reserved',
    paymentStatus: null,
    refundedLate: false,
    isGift: false,
    viewerRole: 'self',
    counterparty: null,
    receiptId: null,
    giftClaimStatus: null,
    giftClaimedAt: null,
    giftClaimExpiresAt: null,
    createdAt: '2026-12-11T00:55:00.000Z',
    expiresAt: '2026-12-11T01:05:00.000Z',
    confirmedAt: null,
    ...overrides,
  };
}

function makeReceipt(receiptId: string, isGift = false) {
  return {
    receiptId,
    qrPayload: receiptId,
    orderId: ORDER_ID,
    offerId: OFFER_ID,
    offerTitle: 'Obsidian Founder Crate',
    gameName: 'Aether Rift',
    stockType: 'numbered',
    quantity: 1,
    serials: [7],
    amountCents: 2500,
    confirmedAt: '2026-12-11T00:58:00.000Z',
    recipient: {
      id: AUTH_USER.id,
      username: AUTH_USER.username,
      displayName: AUTH_USER.displayName,
    },
    isGift,
    giftedBy: isGift ? { username: 'player2', displayName: 'Bram Mercer' } : null,
  };
}

function makeJsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'x-request-id': 'req-ord-1' },
  });
}

function renderOrdersApp(initialEntry: string) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

  return {
    qc,
    ...render(
      <AppProviders queryClient={qc}>
        <MemoryRouter initialEntries={[initialEntry]}>
          <Routes>
            <Route path="/orders" element={<MyPurchasesPage />} />
            <Route path="/orders/:id" element={<OrderDetailPage />} />
            <Route path="/login" element={<div>Login route</div>} />
          </Routes>
        </MemoryRouter>
      </AppProviders>,
    ),
  };
}

describe('OrderDetailPage & MyPurchasesPage', () => {
  const originalLocation = window.location;

  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    });
  });

  it('shows pending-webhook notice on reserved order and starts checkout on Proceed to payment', async () => {
    const user = userEvent.setup();
    let checkoutCalled = false;

    const assignSpy = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...window.location, assign: assignSpy },
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') return makeJsonResponse(200, { user: AUTH_USER });
      if (url === `/api/orders/${ORDER_ID}`) {
        return makeJsonResponse(200, {
          order: makeOrder({ status: 'reserved', paymentStatus: 'pending' }),
          serverTime: '2026-12-11T01:00:00.000Z',
        });
      }
      if (url === `/api/orders/${ORDER_ID}/checkout`) {
        checkoutCalled = true;
        return makeJsonResponse(201, {
          paymentId: '55555555-5555-4555-8555-555555555555',
          orderId: ORDER_ID,
          amountCents: 2500,
          status: 'pending',
          payUrl: 'http://localhost:4000/pay?paymentId=55555555-5555-4555-8555-555555555555',
          expiresAt: '2026-12-11T01:05:00.000Z',
          serverTime: '2026-12-11T01:00:00.000Z',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const { qc } = renderOrdersApp(`/orders/${ORDER_ID}`);

    expect(
      await screen.findByText(/waiting for signed payment webhook confirmation/i),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Proceed to payment' }));

    await waitFor(() => {
      expect(checkoutCalled).toBe(true);
      expect(assignSpy).toHaveBeenCalledWith(
        'http://localhost:4000/pay?paymentId=55555555-5555-4555-8555-555555555555',
      );
    });
    qc.clear();
  });

  it('never fetches or reveals receipt QR for a confirmed gift buyer, and renders receipt QR for self', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') return makeJsonResponse(200, { user: AUTH_USER });
      if (url === `/api/orders/${ORDER_ID}`) {
        return makeJsonResponse(200, {
          order: makeOrder({
            status: 'confirmed',
            paymentStatus: 'succeeded',
            isGift: true,
            viewerRole: 'buyer',
            counterparty: { username: 'player2', displayName: 'Bram Mercer' },
            receiptId: null,
            giftClaimStatus: 'sent',
            giftClaimExpiresAt: '2026-12-14T00:58:00.000Z',
            confirmedAt: '2026-12-11T00:58:00.000Z',
          }),
          serverTime: '2026-12-11T01:00:00.000Z',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const { unmount } = renderOrdersApp(`/orders/${ORDER_ID}`);

    expect(await screen.findByText('Gift Delivery Status')).toBeInTheDocument();
    expect(screen.getByText('Link sent')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /Receipt QR code/i })).not.toBeInTheDocument();
    expect(fetchSpy.mock.calls.some(([u]) => String(u).startsWith('/api/receipts/'))).toBe(false);

    unmount();

    // Now viewerRole='self' with receiptId -> fetches receipt & renders QR code
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') return makeJsonResponse(200, { user: AUTH_USER });
      if (url === `/api/orders/${ORDER_ID}`) {
        return makeJsonResponse(200, {
          order: makeOrder({
            status: 'confirmed',
            paymentStatus: 'succeeded',
            viewerRole: 'self',
            receiptId: 'rcpt_self_123',
            confirmedAt: '2026-12-11T00:58:00.000Z',
          }),
          serverTime: '2026-12-11T01:00:00.000Z',
        });
      }
      if (url === '/api/receipts/rcpt_self_123') {
        return makeJsonResponse(200, makeReceipt('rcpt_self_123'));
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderOrdersApp(`/orders/${ORDER_ID}`);

    expect(await screen.findByText('rcpt_self_123')).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: 'Receipt QR code for rcpt_self_123' }),
    ).toBeInTheDocument();
  });

  it('shows late-refund banner on expired order with refundedLate=true', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') return makeJsonResponse(200, { user: AUTH_USER });
      if (url === `/api/orders/${ORDER_ID}`) {
        return makeJsonResponse(200, {
          order: makeOrder({
            status: 'expired',
            paymentStatus: 'refunded',
            refundedLate: true,
          }),
          serverTime: '2026-12-11T01:10:00.000Z',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderOrdersApp(`/orders/${ORDER_ID}`);

    expect(
      await screen.findByText('Payment arrived after your reservation expired — refunded.'),
    ).toBeInTheDocument();
  });

  it('MyPurchasesPage filters tabs, hides buyer gift QR, and opens modal QR for recipient gift', async () => {
    const user = userEvent.setup();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') return makeJsonResponse(200, { user: AUTH_USER });
      if (url === '/api/orders') {
        return makeJsonResponse(200, {
          items: [
            makeOrder({
              id: '11111111-0000-4000-8000-000000000001',
              offerTitle: 'Gift Sent By Me',
              status: 'confirmed',
              paymentStatus: 'succeeded',
              isGift: true,
              viewerRole: 'buyer',
              counterparty: { username: 'player2', displayName: 'Bram Mercer' },
              receiptId: null,
              giftClaimStatus: 'opened',
              confirmedAt: '2026-12-11T00:58:00.000Z',
            }),
            makeOrder({
              id: '11111111-0000-4000-8000-000000000002',
              offerTitle: 'Gift Received By Me',
              status: 'confirmed',
              paymentStatus: 'succeeded',
              isGift: true,
              viewerRole: 'recipient',
              counterparty: { username: 'player2', displayName: 'Bram Mercer' },
              receiptId: 'rcpt_recip_456',
              giftClaimStatus: 'opened',
              confirmedAt: '2026-12-11T00:58:00.000Z',
            }),
            makeOrder({
              id: '11111111-0000-4000-8000-000000000003',
              offerTitle: 'Late Refunded Hold',
              status: 'expired',
              paymentStatus: 'refunded',
              refundedLate: true,
            }),
          ],
          serverTime: '2026-12-11T01:00:00.000Z',
        });
      }
      if (url === '/api/receipts/rcpt_recip_456') {
        return makeJsonResponse(200, makeReceipt('rcpt_recip_456', true));
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderOrdersApp('/orders');

    expect(await screen.findByText('Gift Sent By Me')).toBeInTheDocument();
    expect(screen.getByText('Gift Received By Me')).toBeInTheDocument();
    expect(screen.getByText('Late Refunded Hold')).toBeInTheDocument();

    // Only 1 "View receipt & QR" button (for recipient gift, never for buyer gift)
    const qrButtons = screen.getAllByRole('button', { name: 'View receipt & QR' });
    expect(qrButtons).toHaveLength(1);

    // Filter to Gifts tab
    await user.click(screen.getByText('Gifts (2)'));
    expect(screen.queryByText('Late Refunded Hold')).not.toBeInTheDocument();
    expect(screen.getByText('Gift Sent By Me')).toBeInTheDocument();

    // Open recipient receipt modal
    await user.click(qrButtons[0]!);
    const modal = await screen.findByRole('dialog');
    expect(await within(modal).findByText('rcpt_recip_456')).toBeInTheDocument();
    expect(
      within(modal).getByRole('img', { name: 'Receipt QR code for rcpt_recip_456' }),
    ).toBeInTheDocument();
  });

  it('renders payment_failed and 404 Order not found with requestId, and redirects unauthenticated /orders to login', async () => {
    // 1. payment_failed
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') return makeJsonResponse(200, { user: AUTH_USER });
      if (url === `/api/orders/${ORDER_ID}`) {
        return makeJsonResponse(200, {
          order: makeOrder({ status: 'payment_failed', paymentStatus: 'failed' }),
          serverTime: '2026-12-11T01:00:00.000Z',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const failedView = renderOrdersApp(`/orders/${ORDER_ID}`);
    expect(
      await screen.findByText('Payment failed — units returned to stock.'),
    ).toBeInTheDocument();
    failedView.unmount();

    // 2. 404 Order not found
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') return makeJsonResponse(200, { user: AUTH_USER });
      if (url === `/api/orders/${ORDER_ID}`) {
        return makeJsonResponse(404, {
          code: 'NOT_FOUND',
          message: 'Order not found',
          requestId: 'req-order-404',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const notFoundView = renderOrdersApp(`/orders/${ORDER_ID}`);
    expect(await screen.findByText('Unable to load order')).toBeInTheDocument();
    expect(screen.getByText('Order not found')).toBeInTheDocument();
    expect(screen.getByText('Request ID: req-order-404')).toBeInTheDocument();
    notFoundView.unmount();

    // 3. Unauthenticated /orders redirects to login
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return makeJsonResponse(401, {
          code: 'UNAUTHORIZED',
          message: 'Auth required',
          requestId: 'req-401',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderOrdersApp('/orders');
    expect(await screen.findByText('Login route')).toBeInTheDocument();
  });

  it('shows SessionErrorCard with requestId and Retry instead of redirecting to /login when /api/auth/me returns 503', async () => {
    const user = userEvent.setup();
    let meCalls = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        meCalls += 1;
        if (meCalls === 1) {
          return new Response(
            JSON.stringify({
              code: 'SERVER_BUSY',
              message: 'Session store temporarily busy',
              requestId: 'req-orders-503',
            }),
            {
              status: 503,
              headers: { 'content-type': 'application/json', 'x-request-id': 'req-orders-503' },
            },
          );
        }
        return makeJsonResponse(200, { user: AUTH_USER });
      }
      if (url === '/api/orders') {
        return makeJsonResponse(200, {
          items: [],
          serverTime: '2026-12-11T01:00:00.000Z',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderOrdersApp('/orders');

    expect(await screen.findByText('Unable to verify session')).toBeInTheDocument();
    expect(screen.getByText('Session store temporarily busy')).toBeInTheDocument();
    expect(screen.getByText('Request ID: req-orders-503')).toBeInTheDocument();
    expect(screen.queryByText('Login route')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('My Purchases')).toBeInTheDocument();
    expect(meCalls).toBe(2);
  });

  it('shows SessionErrorCard on OrderDetailPage instead of redirecting to /login on 503 /api/auth/me', async () => {
    const user = userEvent.setup();
    let meCalls = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        meCalls += 1;
        if (meCalls === 1) {
          return new Response(
            JSON.stringify({
              code: 'SERVER_BUSY',
              message: 'Session check failed',
              requestId: 'req-order-detail-503',
            }),
            {
              status: 503,
              headers: {
                'content-type': 'application/json',
                'x-request-id': 'req-order-detail-503',
              },
            },
          );
        }
        return makeJsonResponse(200, { user: AUTH_USER });
      }
      if (url === `/api/orders/${ORDER_ID}`) {
        return makeJsonResponse(200, {
          order: makeOrder({ status: 'expired' }),
          serverTime: '2026-12-11T01:10:00.000Z',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderOrdersApp(`/orders/${ORDER_ID}`);

    expect(await screen.findByText('Unable to verify session')).toBeInTheDocument();
    expect(screen.getByText('Session check failed')).toBeInTheDocument();
    expect(screen.getByText('Request ID: req-order-detail-503')).toBeInTheDocument();
    expect(screen.queryByText('Login route')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Reservation expired')).toBeInTheDocument();
    expect(meCalls).toBe(2);
  });

  it('shows late-refund banner on payment_failed order with refundedLate=true on OrderDetailPage and MyPurchasesPage', async () => {
    const failedLateOrder = makeOrder({
      status: 'payment_failed',
      paymentStatus: 'refund_pending',
      refundedLate: true,
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') return makeJsonResponse(200, { user: AUTH_USER });
      if (url === `/api/orders/${ORDER_ID}`) {
        return makeJsonResponse(200, {
          order: failedLateOrder,
          serverTime: '2026-12-11T01:10:00.000Z',
        });
      }
      if (url === '/api/orders') {
        return makeJsonResponse(200, {
          items: [failedLateOrder],
          serverTime: '2026-12-11T01:10:00.000Z',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const detailRender = renderOrdersApp(`/orders/${ORDER_ID}`);
    expect(await screen.findByText('Late payment refund in progress')).toBeInTheDocument();
    expect(
      screen.getByText('Payment arrived after payment failed — automatic refund in progress…'),
    ).toBeInTheDocument();
    detailRender.qc.clear();
    detailRender.unmount();

    const listRender = renderOrdersApp('/orders');
    expect(await screen.findByText('Late payment refund in progress')).toBeInTheDocument();
    expect(
      screen.getByText('Payment arrived after payment failed — automatic refund in progress…'),
    ).toBeInTheDocument();
    listRender.qc.clear();
  });

  it('stops 1s polling on OrderDetailPage when order fetch returns 401 after an initial reserved state', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let view: ReturnType<typeof renderOrdersApp> | undefined;
    try {
      let orderCalls = 0;

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === '/api/auth/me') return makeJsonResponse(200, { user: AUTH_USER });
        if (url === `/api/orders/${ORDER_ID}`) {
          orderCalls += 1;
          if (orderCalls === 1) {
            return makeJsonResponse(200, {
              order: makeOrder({ status: 'reserved', paymentStatus: 'pending' }),
              serverTime: '2026-12-11T01:00:00.000Z',
            });
          }
          return makeJsonResponse(401, {
            code: 'UNAUTHORIZED',
            message: 'Session expired',
            requestId: 'req-order-401',
          });
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      });

      view = renderOrdersApp(`/orders/${ORDER_ID}`);

      expect(
        await screen.findByText(/waiting for signed payment webhook confirmation/i),
      ).toBeInTheDocument();
      expect(orderCalls).toBe(1);

      // Next 1s poll hits 401; further timer ticks must not keep polling
      await vi.advanceTimersByTimeAsync(1_200);
      await waitFor(() => {
        expect(orderCalls).toBe(2);
      });

      await vi.advanceTimersByTimeAsync(3_500);
      expect(orderCalls).toBe(2);
    } finally {
      view?.qc.clear();
      view?.unmount();
      vi.useRealTimers();
    }
  });

  it('continues 1s polling on OrderDetailPage through transient 503 and recovers when webhook confirms', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let view: ReturnType<typeof renderOrdersApp> | undefined;
    try {
      let orderCalls = 0;

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === '/api/auth/me') return makeJsonResponse(200, { user: AUTH_USER });
        if (url === `/api/orders/${ORDER_ID}`) {
          orderCalls += 1;
          if (orderCalls === 1) {
            return makeJsonResponse(200, {
              order: makeOrder({ status: 'reserved', paymentStatus: 'pending' }),
              serverTime: '2026-12-11T01:00:00.000Z',
            });
          }
          if (orderCalls === 2) {
            return makeJsonResponse(503, {
              code: 'SERVER_BUSY',
              message: 'Temporary busy',
              requestId: 'req-order-503',
            });
          }
          return makeJsonResponse(200, {
            order: makeOrder({
              status: 'confirmed',
              paymentStatus: 'succeeded',
              receiptId: 'rcpt_recovered_503',
              confirmedAt: '2026-12-11T01:00:02.000Z',
            }),
            serverTime: '2026-12-11T01:00:02.000Z',
          });
        }
        if (url === '/api/receipts/rcpt_recovered_503') {
          return makeJsonResponse(200, makeReceipt('rcpt_recovered_503'));
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      });

      view = renderOrdersApp(`/orders/${ORDER_ID}`);

      expect(
        await screen.findByText(/waiting for signed payment webhook confirmation/i),
      ).toBeInTheDocument();
      expect(orderCalls).toBe(1);

      // Tick 1 hits transient 503; tick 2 recovers to confirmed
      await vi.advanceTimersByTimeAsync(1_100);
      await waitFor(() => {
        expect(orderCalls).toBe(2);
      });

      await vi.advanceTimersByTimeAsync(1_100);
      expect(await screen.findByText('rcpt_recovered_503')).toBeInTheDocument();
      expect(orderCalls).toBe(3);
    } finally {
      view?.qc.clear();
      view?.unmount();
      vi.useRealTimers();
    }
  });

  it('does not render empty-state card under error alert when GET /api/orders fails on MyPurchasesPage', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') return makeJsonResponse(200, { user: AUTH_USER });
      if (url === '/api/orders') {
        return makeJsonResponse(503, {
          code: 'SERVER_BUSY',
          message: 'Database busy',
          requestId: 'req-orders-503',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderOrdersApp('/orders');

    expect(await screen.findByText('Database busy')).toBeInTheDocument();
    expect(screen.queryByText('No orders in this view')).not.toBeInTheDocument();
  });
});
