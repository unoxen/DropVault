import { QueryClient } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppProviders } from '../src/App.js';
import { AdminOrdersPage } from '../src/pages/admin/AdminOrdersPage.js';

const OFFER_1_ID = 'aaaa1111-1111-4111-8111-111111111111';
const OFFER_2_ID = 'bbbb2222-2222-4222-8222-222222222222';

const ORDER_GIFT_CONFIRMED = {
  id: '10000000-0000-4000-8000-000000000001',
  offerId: OFFER_1_ID,
  offerTitle: 'Obsidian Founder Crate',
  buyer: {
    id: '20000000-0000-4000-8000-000000000001',
    username: 'player1',
    displayName: 'Aria Vance',
  },
  recipient: {
    id: '20000000-0000-4000-8000-000000000002',
    username: 'player2',
    displayName: 'Kai Mercer',
  },
  isGift: true,
  quantity: 2,
  serials: [3, 4],
  amountCents: 5000,
  status: 'confirmed',
  createdAt: '2026-12-11T01:00:00.000Z',
  expiresAt: '2026-12-11T01:07:00.000Z',
  confirmedAt: '2026-12-11T01:01:00.000Z',
  receiptId: 'rcpt_gift_123',
  refundedLate: false,
  payment: {
    id: '30000000-0000-4000-8000-000000000001',
    status: 'succeeded',
    amountCents: 5000,
    refundRef: null,
    createdAt: '2026-12-11T01:00:10.000Z',
    updatedAt: '2026-12-11T01:01:00.000Z',
  },
  webhookEvents: [
    {
      id: '1',
      providerEventId: 'evt_applied_1',
      eventType: 'payment.succeeded',
      receivedAt: '2026-12-11T01:01:00.000Z',
      result: 'applied',
    },
    {
      id: '2',
      providerEventId: 'evt_dup_1',
      eventType: 'payment.succeeded',
      receivedAt: '2026-12-11T01:01:05.000Z',
      result: 'duplicate',
    },
    {
      id: '3',
      providerEventId: 'evt_stale_1',
      eventType: 'payment.failed',
      receivedAt: '2026-12-11T01:01:10.000Z',
      result: 'ignored_stale',
    },
  ],
};

const ORDER_LATE_REFUND = {
  id: '10000000-0000-4000-8000-000000000002',
  offerId: OFFER_2_ID,
  offerTitle: 'Solaris Vanguard Pool',
  buyer: {
    id: '20000000-0000-4000-8000-000000000003',
    username: 'player3',
    displayName: 'Nova Lin',
  },
  recipient: {
    id: '20000000-0000-4000-8000-000000000003',
    username: 'player3',
    displayName: 'Nova Lin',
  },
  isGift: false,
  quantity: 3,
  serials: null,
  amountCents: 4500,
  status: 'expired',
  createdAt: '2026-12-11T00:40:00.000Z',
  expiresAt: '2026-12-11T00:47:00.000Z',
  confirmedAt: null,
  receiptId: null,
  refundedLate: true,
  payment: {
    id: '30000000-0000-4000-8000-000000000002',
    status: 'refunded',
    amountCents: 4500,
    refundRef: 'ref_mock_9988',
    createdAt: '2026-12-11T00:40:10.000Z',
    updatedAt: '2026-12-11T00:50:00.000Z',
  },
  webhookEvents: [
    {
      id: '4',
      providerEventId: 'evt_late_1',
      eventType: 'payment.succeeded',
      receivedAt: '2026-12-11T00:49:00.000Z',
      result: 'late_refund',
    },
  ],
};

const ORDER_NO_WEBHOOKS = {
  id: '10000000-0000-4000-8000-000000000003',
  offerId: OFFER_2_ID,
  offerTitle: 'Solaris Vanguard Pool',
  buyer: {
    id: '20000000-0000-4000-8000-000000000004',
    username: 'player4',
    displayName: 'Rook Sterling',
  },
  recipient: {
    id: '20000000-0000-4000-8000-000000000004',
    username: 'player4',
    displayName: 'Rook Sterling',
  },
  isGift: false,
  quantity: 1,
  serials: null,
  amountCents: 1500,
  status: 'reserved',
  createdAt: '2026-12-11T01:05:00.000Z',
  expiresAt: '2026-12-11T01:12:00.000Z',
  confirmedAt: null,
  receiptId: null,
  refundedLate: false,
  payment: null,
  webhookEvents: [],
};

function makeJsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'x-request-id': 'req-orders-1' },
  });
}

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="orders-url">{`${loc.pathname}${loc.search}`}</div>;
}

function renderOrders(initialEntry = '/admin/orders') {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <AppProviders queryClient={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <LocationProbe />
        <Routes>
          <Route path="/admin/orders" element={<AdminOrdersPage />} />
          <Route path="/admin/stock" element={<div>Stock page</div>} />
        </Routes>
      </MemoryRouter>
    </AppProviders>,
  );
}

describe('AdminOrdersPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders orders with gift recipient, serials vs pooled qty, late refund badge, and expandable webhook history', async () => {
    const user = userEvent.setup();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/offers?')) {
        return makeJsonResponse(200, {
          items: [
            {
              id: OFFER_1_ID,
              gameId: '11111111-1111-4111-8111-111111111111',
              gameSlug: 'aether-rift',
              gameName: 'Aether Rift',
              title: 'Obsidian Founder Crate',
              description: '',
              category: 'bundle',
              priceCents: 2500,
              stockType: 'numbered',
              totalStock: 10,
              availableCount: 5,
              reservedCount: 0,
              soldCount: 5,
              perPlayerLimit: 2,
              opensAt: '2026-12-10T00:00:00.000Z',
              endsAt: '2026-12-15T00:00:00.000Z',
              dropState: 'live',
            },
            {
              id: OFFER_2_ID,
              gameId: '22222222-2222-4222-8222-222222222222',
              gameSlug: 'chrono-forge',
              gameName: 'Chrono Forge',
              title: 'Solaris Vanguard Pool',
              description: '',
              category: 'skin',
              priceCents: 1500,
              stockType: 'pooled',
              totalStock: 20,
              availableCount: 15,
              reservedCount: 1,
              soldCount: 4,
              perPlayerLimit: 3,
              opensAt: '2026-12-10T01:00:00.000Z',
              endsAt: '2026-12-15T00:00:00.000Z',
              dropState: 'live',
            },
          ],
          total: 2,
          page: 1,
          pageSize: 100,
          serverTime: '2026-12-11T01:05:00.000Z',
        });
      }
      if (url.startsWith('/api/admin/orders')) {
        return makeJsonResponse(200, {
          items: [ORDER_GIFT_CONFIRMED, ORDER_LATE_REFUND, ORDER_NO_WEBHOOKS],
          total: 3,
          page: 1,
          pageSize: 25,
          serverTime: '2026-12-11T01:05:00.000Z',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderOrders();

    expect(await screen.findByText('Obsidian Founder Crate')).toBeInTheDocument();
    expect(screen.getByText('Gift → Kai Mercer (@player2)')).toBeInTheDocument();
    expect(screen.getByText('#3, #4')).toBeInTheDocument();
    expect(screen.getByText('Qty 3')).toBeInTheDocument();
    expect(screen.getByText('Late refund')).toBeInTheDocument();
    expect(screen.getByText('ref_mock_9988')).toBeInTheDocument();
    expect(screen.getByText('No checkout')).toBeInTheDocument();

    // Expand first order webhook history
    const toggle1 = screen.getByRole('button', {
      name: `Toggle webhook history for order ${ORDER_GIFT_CONFIRMED.id}`,
    });
    expect(toggle1).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle1);
    expect(toggle1).toHaveAttribute('aria-expanded', 'true');

    expect(screen.getByText('evt_applied_1')).toBeInTheDocument();
    expect(screen.getByText('APPLIED')).toBeInTheDocument();
    expect(screen.getByText('evt_dup_1')).toBeInTheDocument();
    expect(screen.getByText('DUPLICATE')).toBeInTheDocument();
    expect(screen.getByText('evt_stale_1')).toBeInTheDocument();
    expect(screen.getByText('IGNORED STALE')).toBeInTheDocument();

    // Expand second order (LATE REFUND)
    await user.click(
      screen.getByRole('button', {
        name: `Toggle webhook history for order ${ORDER_LATE_REFUND.id}`,
      }),
    );
    expect(screen.getByText('evt_late_1')).toBeInTheDocument();
    expect(screen.getByText('LATE REFUND')).toBeInTheDocument();

    // Expand third order (empty webhook history)
    await user.click(
      screen.getByRole('button', {
        name: `Toggle webhook history for order ${ORDER_NO_WEBHOOKS.id}`,
      }),
    );
    expect(screen.getByText('No webhook events recorded yet.')).toBeInTheDocument();
  });

  it('updates query params on status, paymentStatus, and offerId filter changes and resets page to 1', async () => {
    const user = userEvent.setup();
    const orderUrls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/offers?')) {
        return makeJsonResponse(200, {
          items: [
            {
              id: OFFER_1_ID,
              gameId: '11111111-1111-4111-8111-111111111111',
              gameSlug: 'aether-rift',
              gameName: 'Aether Rift',
              title: 'Obsidian Founder Crate',
              description: '',
              category: 'bundle',
              priceCents: 2500,
              stockType: 'numbered',
              totalStock: 10,
              availableCount: 5,
              reservedCount: 0,
              soldCount: 5,
              perPlayerLimit: 2,
              opensAt: '2026-12-10T00:00:00.000Z',
              endsAt: '2026-12-15T00:00:00.000Z',
              dropState: 'live',
            },
          ],
          total: 1,
          page: 1,
          pageSize: 100,
          serverTime: '2026-12-11T01:05:00.000Z',
        });
      }
      if (url.startsWith('/api/admin/orders')) {
        orderUrls.push(url);
        return makeJsonResponse(200, {
          items: [],
          total: 0,
          page: 1,
          pageSize: 25,
          serverTime: '2026-12-11T01:05:00.000Z',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderOrders('/admin/orders?page=3');

    expect(await screen.findByText('No orders found')).toBeInTheDocument();
    expect(orderUrls[0]).toContain('page=3');

    // Select Offer filter -> resets page to 1
    await user.click(screen.getByPlaceholderText('All offers'));
    await user.click(
      await screen.findByRole('option', { name: 'Obsidian Founder Crate (Aether Rift)' }),
    );
    await waitFor(() => {
      expect(
        orderUrls.some((u) => u.includes(`offerId=${OFFER_1_ID}`) && u.includes('page=1')),
      ).toBe(true);
    });

    // Select Order status filter
    await user.click(screen.getByPlaceholderText('All order statuses'));
    await user.click(await screen.findByRole('option', { name: 'Confirmed' }));
    await waitFor(() => {
      expect(
        orderUrls.some(
          (u) =>
            u.includes(`offerId=${OFFER_1_ID}`) &&
            u.includes('status=confirmed') &&
            u.includes('page=1'),
        ),
      ).toBe(true);
    });

    // Select Payment status filter
    await user.click(screen.getByPlaceholderText('All payment statuses'));
    await user.click(await screen.findByRole('option', { name: 'Refunded' }));
    await waitFor(() => {
      expect(
        orderUrls.some(
          (u) =>
            u.includes(`offerId=${OFFER_1_ID}`) &&
            u.includes('status=confirmed') &&
            u.includes('paymentStatus=refunded') &&
            u.includes('page=1'),
        ),
      ).toBe(true);
    });

    // Reset filters clears all query params
    await user.click(screen.getByRole('button', { name: 'Reset filters' }));
    await waitFor(() => {
      expect(screen.getByTestId('orders-url')).toHaveTextContent('/admin/orders');
    });
  });

  it('preserves deep-linked offerId option even when absent from page 1 offers and surfaces API errors', async () => {
    const DEEP_OFFER_ID = 'dddd4444-4444-4444-8444-444444444444';

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/offers?')) {
        return makeJsonResponse(200, {
          items: [],
          total: 0,
          page: 1,
          pageSize: 100,
          serverTime: '2026-12-11T01:05:00.000Z',
        });
      }
      if (url.startsWith('/api/admin/orders')) {
        return makeJsonResponse(503, {
          code: 'SERVER_BUSY',
          message: 'Orders query timed out',
          requestId: 'req-orders-503',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderOrders(`/admin/orders?offerId=${DEEP_OFFER_ID}`);

    expect(await screen.findByText('Unable to load orders')).toBeInTheDocument();
    expect(screen.getByText('Orders query timed out')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('All offers')).toHaveValue(
      `Offer ${DEEP_OFFER_ID.slice(0, 8)}…`,
    );
  });

  it('supports pagination when total exceeds pageSize, Refresh refetch, and empty-state Reset all filters', async () => {
    const user = userEvent.setup();
    const orderUrls: string[] = [];
    let forceEmpty = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/offers?')) {
        return makeJsonResponse(200, {
          items: [],
          total: 0,
          page: 1,
          pageSize: 100,
          serverTime: '2026-12-11T01:05:00.000Z',
        });
      }
      if (url.startsWith('/api/admin/orders')) {
        orderUrls.push(url);
        const parsed = new URL(url, 'http://localhost:8080');
        const pageNum = Number(parsed.searchParams.get('page') ?? '1');
        if (forceEmpty) {
          return makeJsonResponse(200, {
            items: [],
            total: 0,
            page: pageNum,
            pageSize: 25,
            serverTime: '2026-12-11T01:05:00.000Z',
          });
        }
        return makeJsonResponse(200, {
          items: [pageNum === 1 ? ORDER_GIFT_CONFIRMED : ORDER_LATE_REFUND],
          total: 30,
          page: pageNum,
          pageSize: 25,
          serverTime: '2026-12-11T01:05:00.000Z',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderOrders('/admin/orders?status=confirmed');

    expect(await screen.findByText('Showing 1–25 of 30 orders')).toBeInTheDocument();
    expect(screen.getByText('Obsidian Founder Crate')).toBeInTheDocument();

    // Navigate to page 2
    await user.click(screen.getByRole('button', { name: '2' }));
    expect(await screen.findByText('Showing 26–30 of 30 orders')).toBeInTheDocument();
    expect(screen.getByText('Solaris Vanguard Pool')).toBeInTheDocument();
    expect(screen.getByTestId('orders-url')).toHaveTextContent(
      '/admin/orders?status=confirmed&page=2',
    );
    expect(orderUrls.some((u) => u.includes('page=2') && u.includes('pageSize=25'))).toBe(true);

    // Refresh refetches current filtered page and reflects updated empty state
    forceEmpty = true;
    const countBeforeRefresh = orderUrls.length;
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => {
      expect(orderUrls.length).toBeGreaterThan(countBeforeRefresh);
    });
    expect(await screen.findByText('No orders found')).toBeInTheDocument();

    // Empty-state "Reset all filters" clears status and page params
    forceEmpty = false;
    await user.click(screen.getByRole('button', { name: 'Reset all filters' }));
    await waitFor(() => {
      expect(screen.getByTestId('orders-url')).toHaveTextContent('/admin/orders');
    });
    expect(await screen.findByText('Showing 1–25 of 30 orders')).toBeInTheDocument();
  });

  it('offers a Go to page 1 escape hatch when visiting an out-of-range page without filters', async () => {
    const user = userEvent.setup();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/offers?')) {
        return makeJsonResponse(200, {
          items: [],
          total: 0,
          page: 1,
          pageSize: 100,
          serverTime: '2026-12-11T01:05:00.000Z',
        });
      }
      if (url.startsWith('/api/admin/orders')) {
        const parsed = new URL(url, 'http://localhost:8080');
        const pageNum = Number(parsed.searchParams.get('page') ?? '1');
        if (pageNum === 2) {
          return makeJsonResponse(200, {
            items: [],
            total: 5,
            page: 2,
            pageSize: 25,
            serverTime: '2026-12-11T01:05:00.000Z',
          });
        }
        return makeJsonResponse(200, {
          items: [ORDER_GIFT_CONFIRMED],
          total: 5,
          page: 1,
          pageSize: 25,
          serverTime: '2026-12-11T01:05:00.000Z',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderOrders('/admin/orders?page=2');

    expect(await screen.findByText('No orders found')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reset all filters' })).not.toBeInTheDocument();

    // Pagination control is rendered for out-of-range page > 1 and page 1 button is clickable
    await user.click(screen.getByRole('button', { name: '1' }));
    await waitFor(() => {
      expect(screen.getByTestId('orders-url')).toHaveTextContent('/admin/orders?page=1');
    });
    expect(await screen.findByText('Obsidian Founder Crate')).toBeInTheDocument();
  });

  it('navigates cleanly via Go to page 1 button on an out-of-range empty page', async () => {
    const user = userEvent.setup();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/offers?')) {
        return makeJsonResponse(200, {
          items: [],
          total: 0,
          page: 1,
          pageSize: 100,
          serverTime: '2026-12-11T01:05:00.000Z',
        });
      }
      if (url.startsWith('/api/admin/orders')) {
        const parsed = new URL(url, 'http://localhost:8080');
        const pageNum = Number(parsed.searchParams.get('page') ?? '1');
        if (pageNum === 2) {
          return makeJsonResponse(200, {
            items: [],
            total: 5,
            page: 2,
            pageSize: 25,
            serverTime: '2026-12-11T01:05:00.000Z',
          });
        }
        return makeJsonResponse(200, {
          items: [ORDER_GIFT_CONFIRMED],
          total: 5,
          page: 1,
          pageSize: 25,
          serverTime: '2026-12-11T01:05:00.000Z',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderOrders('/admin/orders?page=2');

    expect(await screen.findByText('No orders found')).toBeInTheDocument();
    expect(screen.getByText('Showing 0 of 5 orders')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reset all filters' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Go to page 1' }));

    await waitFor(() => {
      expect(screen.getByTestId('orders-url')).toHaveTextContent('/admin/orders');
    });
    expect(await screen.findByText('Obsidian Founder Crate')).toBeInTheDocument();
  });

  it('preserves active filters when using Go to page 1 on an out-of-range filtered page', async () => {
    const user = userEvent.setup();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/offers?')) {
        return makeJsonResponse(200, {
          items: [],
          total: 0,
          page: 1,
          pageSize: 100,
          serverTime: '2026-12-11T01:05:00.000Z',
        });
      }
      if (url.startsWith('/api/admin/orders')) {
        const parsed = new URL(url, 'http://localhost:8080');
        const pageNum = Number(parsed.searchParams.get('page') ?? '1');
        if (pageNum === 2) {
          return makeJsonResponse(200, {
            items: [],
            total: 5,
            page: 2,
            pageSize: 25,
            serverTime: '2026-12-11T01:05:00.000Z',
          });
        }
        return makeJsonResponse(200, {
          items: [ORDER_GIFT_CONFIRMED],
          total: 5,
          page: 1,
          pageSize: 25,
          serverTime: '2026-12-11T01:05:00.000Z',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderOrders('/admin/orders?status=confirmed&page=2');

    expect(await screen.findByText('No orders found')).toBeInTheDocument();
    expect(screen.getByText('Showing 0 of 5 orders')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Go to page 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reset all filters' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Go to page 1' }));

    await waitFor(() => {
      expect(screen.getByTestId('orders-url')).toHaveTextContent('/admin/orders?status=confirmed');
    });
    expect(await screen.findByText('Obsidian Founder Crate')).toBeInTheDocument();
  });
});
