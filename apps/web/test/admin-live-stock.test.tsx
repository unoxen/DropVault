import { QueryClient } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppProviders } from '../src/App.js';
import { AdminLiveStockPage } from '../src/pages/admin/AdminLiveStockPage.js';

const OFFER_1 = {
  id: 'aaaa1111-1111-4111-8111-111111111111',
  gameId: '11111111-1111-4111-8111-111111111111',
  gameSlug: 'aether-rift',
  gameName: 'Aether Rift',
  title: 'Obsidian Founder Crate',
  description: 'Numbered collector drop',
  category: 'bundle',
  priceCents: 2500,
  stockType: 'numbered',
  totalStock: 100,
  availableCount: 70,
  reservedCount: 10,
  soldCount: 20,
  perPlayerLimit: 2,
  opensAt: '2026-12-10T00:00:00.000Z',
  endsAt: '2026-12-15T00:00:00.000Z',
  dropState: 'live',
};

const OFFER_2 = {
  id: 'bbbb2222-2222-4222-8222-222222222222',
  gameId: '22222222-2222-4222-8222-222222222222',
  gameSlug: 'chrono-forge',
  gameName: 'Chrono Forge',
  title: 'Solaris Vanguard Pool',
  description: 'Pooled drop',
  category: 'skin',
  priceCents: 1500,
  stockType: 'pooled',
  totalStock: 50,
  availableCount: 40,
  reservedCount: 5,
  soldCount: 5,
  perPlayerLimit: 3,
  opensAt: '2026-12-10T01:00:00.000Z',
  endsAt: '2026-12-15T00:00:00.000Z',
  dropState: 'live',
};

const DEEP_OFFER = {
  id: 'cccc3333-3333-4333-8333-333333333333',
  gameId: '11111111-1111-4111-8111-111111111111',
  gameSlug: 'aether-rift',
  gameName: 'Aether Rift',
  title: 'Deep Link Relic',
  description: 'Page 2 offer',
  category: 'currency_pack',
  priceCents: 999,
  stockType: 'pooled',
  totalStock: 200,
  availableCount: 150,
  reservedCount: 25,
  soldCount: 25,
  perPlayerLimit: 5,
  opensAt: '2026-12-09T00:00:00.000Z',
  endsAt: '2026-12-16T00:00:00.000Z',
  dropState: 'live',
};

function makeJsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'x-request-id': 'req-stock-1' },
  });
}

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="stock-url">{`${loc.pathname}${loc.search}`}</div>;
}

function renderLiveStock(initialEntry = '/admin/stock') {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  const rendered = render(
    <AppProviders queryClient={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <LocationProbe />
        <Routes>
          <Route path="/admin/stock" element={<AdminLiveStockPage />} />
          <Route path="/admin/orders" element={<div>Orders page</div>} />
          <Route path="/offers/:id" element={<div>Storefront page</div>} />
        </Routes>
      </MemoryRouter>
    </AppProviders>,
  );

  return { ...rendered, qc };
}

describe('AdminLiveStockPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('auto-selects first drop, switches selection, renders KPIs, DvStockMeter, and Reconciled badge', async () => {
    const user = userEvent.setup();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/offers?')) {
        return makeJsonResponse(200, {
          items: [OFFER_1, OFFER_2],
          total: 2,
          page: 1,
          pageSize: 12,
          serverTime: '2026-12-11T01:00:00.000Z',
        });
      }
      if (url === `/api/admin/offers/${OFFER_1.id}/stock`) {
        return makeJsonResponse(200, {
          offerId: OFFER_1.id,
          stockType: 'numbered',
          total: 100,
          available: 70,
          reserved: 10,
          sold: 20,
          dropState: 'live',
          reconcile: { ok: true, diffs: [] },
          serverTime: '2026-12-11T01:00:00.000Z',
        });
      }
      if (url === `/api/admin/offers/${OFFER_2.id}/stock`) {
        return makeJsonResponse(200, {
          offerId: OFFER_2.id,
          stockType: 'pooled',
          total: 50,
          available: 40,
          reserved: 5,
          sold: 5,
          dropState: 'live',
          reconcile: { ok: true, diffs: [] },
          serverTime: '2026-12-11T01:00:02.000Z',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderLiveStock();

    expect(await screen.findByText('Reconciled')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Obsidian Founder Crate' })).toBeInTheDocument();
    expect(screen.getByText('100')).toBeInTheDocument();
    expect(screen.getByText('70')).toBeInTheDocument();
    expect(screen.getByText('10')).toBeInTheDocument();
    expect(screen.getByText('20')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Stock availability' })).toHaveAttribute(
      'aria-valuenow',
      '70',
    );
    expect(screen.getByRole('link', { name: 'Inspect orders' })).toHaveAttribute(
      'href',
      `/admin/orders?offerId=${OFFER_1.id}`,
    );
    expect(screen.getByRole('link', { name: 'View in storefront' })).toHaveAttribute(
      'href',
      `/offers/${OFFER_1.id}`,
    );

    // Select second drop in list
    await user.click(screen.getByRole('button', { name: /Solaris Vanguard Pool/i }));

    await waitFor(() => {
      expect(screen.getByTestId('stock-url')).toHaveTextContent(
        `/admin/stock?offerId=${OFFER_2.id}`,
      );
    });
    expect(
      await screen.findByRole('heading', { name: 'Solaris Vanguard Pool' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Stock availability' })).toHaveAttribute(
      'aria-valuenow',
      '40',
    );
  });

  it('renders Inventory drift detected alert listing every diff when reconcile.ok is false', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/offers?')) {
        return makeJsonResponse(200, {
          items: [OFFER_1],
          total: 1,
          page: 1,
          pageSize: 12,
          serverTime: '2026-12-11T01:00:00.000Z',
        });
      }
      if (url === `/api/admin/offers/${OFFER_1.id}/stock`) {
        return makeJsonResponse(200, {
          offerId: OFFER_1.id,
          stockType: 'numbered',
          total: 100,
          available: 70,
          reserved: 10,
          sold: 19,
          dropState: 'live',
          reconcile: {
            ok: false,
            diffs: ['offers.sold_count (19) != orders confirmed sum (20)', 'units sold mismatch'],
          },
          serverTime: '2026-12-11T01:00:00.000Z',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderLiveStock();

    expect(await screen.findByText('Inventory drift detected')).toBeInTheDocument();
    expect(
      screen.getByText('offers.sold_count (19) != orders confirmed sum (20)'),
    ).toBeInTheDocument();
    expect(screen.getByText('units sold mismatch')).toBeInTheDocument();
    expect(screen.queryByText('Reconciled')).not.toBeInTheDocument();
  });

  it('loads deep-linked offerId via fallback useOfferQuery when not present on page 1', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/offers?')) {
        return makeJsonResponse(200, {
          items: [OFFER_1],
          total: 1,
          page: 1,
          pageSize: 12,
          serverTime: '2026-12-11T01:00:00.000Z',
        });
      }
      if (url === `/api/offers/${DEEP_OFFER.id}`) {
        return makeJsonResponse(200, {
          offer: DEEP_OFFER,
          units: [],
          myUsage: null,
          serverTime: '2026-12-11T01:00:00.000Z',
        });
      }
      if (url === `/api/admin/offers/${DEEP_OFFER.id}/stock`) {
        return makeJsonResponse(200, {
          offerId: DEEP_OFFER.id,
          stockType: 'pooled',
          total: 200,
          available: 150,
          reserved: 25,
          sold: 25,
          dropState: 'live',
          reconcile: { ok: true, diffs: [] },
          serverTime: '2026-12-11T01:00:00.000Z',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderLiveStock(`/admin/stock?offerId=${DEEP_OFFER.id}`);

    expect(await screen.findByRole('heading', { name: 'Deep Link Relic' })).toBeInTheDocument();
    expect(screen.getByText('Reconciled')).toBeInTheDocument();
    expect(screen.getByText('150')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Stock availability' })).toHaveAttribute(
      'aria-valuenow',
      '150',
    );
  });

  it('surfaces stock endpoint 404/503 error via DvAlert and supports Refresh now / Retry', async () => {
    const user = userEvent.setup();
    let stockCalls = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/offers?')) {
        return makeJsonResponse(200, {
          items: [OFFER_1],
          total: 1,
          page: 1,
          pageSize: 12,
          serverTime: '2026-12-11T01:00:00.000Z',
        });
      }
      if (url === `/api/admin/offers/${OFFER_1.id}/stock`) {
        stockCalls += 1;
        if (stockCalls === 1) {
          return makeJsonResponse(503, {
            code: 'SERVER_BUSY',
            message: 'Lock timeout on stock snapshot',
            requestId: 'req-stock-503',
          });
        }
        return makeJsonResponse(200, {
          offerId: OFFER_1.id,
          stockType: 'numbered',
          total: 100,
          available: 69,
          reserved: 11,
          sold: 20,
          dropState: 'live',
          reconcile: { ok: true, diffs: [] },
          serverTime: '2026-12-11T01:00:05.000Z',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderLiveStock();

    expect(await screen.findByText('Unable to load live stock')).toBeInTheDocument();
    expect(screen.getByText('Lock timeout on stock snapshot')).toBeInTheDocument();
    expect(screen.getByText('Request ID: req-stock-503')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Reconciled')).toBeInTheDocument();
    expect(screen.getByText('69')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Refresh now' }));
    await waitFor(() => {
      expect(stockCalls).toBe(3);
    });
  });

  it('polls stock endpoint every 2s automatically and filters drop list by search and state', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let view: ReturnType<typeof renderLiveStock> | undefined;
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const offerListUrls: string[] = [];
      let stockCalls = 0;

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.startsWith('/api/offers?')) {
          offerListUrls.push(url);
          const filtered = url.includes('q=Solaris') ? [OFFER_2] : [OFFER_1, OFFER_2];
          return makeJsonResponse(200, {
            items: filtered,
            total: filtered.length,
            page: 1,
            pageSize: 12,
            serverTime: '2026-12-11T01:00:00.000Z',
          });
        }
        if (url === `/api/admin/offers/${OFFER_1.id}/stock`) {
          stockCalls += 1;
          const reserved = stockCalls >= 2 ? 12 : 10;
          const available = 80 - reserved;
          return makeJsonResponse(200, {
            offerId: OFFER_1.id,
            stockType: 'numbered',
            total: 100,
            available,
            reserved,
            sold: 20,
            dropState: 'live',
            reconcile: { ok: true, diffs: [] },
            serverTime: '2026-12-11T01:00:02.000Z',
          });
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      });

      view = renderLiveStock();

      expect(await screen.findByText('Reconciled')).toBeInTheDocument();
      expect(screen.getByText('70')).toBeInTheDocument();
      expect(stockCalls).toBe(1);

      // Advance past the 2_000ms refetchInterval
      await vi.advanceTimersByTimeAsync(2_100);
      await waitFor(() => {
        expect(stockCalls).toBeGreaterThanOrEqual(2);
      });
      expect(await screen.findByText('68')).toBeInTheDocument();
      expect(screen.getByText('12')).toBeInTheDocument();

      // Search drops (debounced 250ms) and filter by Drop state
      await user.type(screen.getByLabelText('Search drops'), 'Solaris');
      await vi.advanceTimersByTimeAsync(300);
      await waitFor(() => {
        expect(offerListUrls.some((u) => u.includes('q=Solaris'))).toBe(true);
      });

      await user.click(screen.getByRole('textbox', { name: 'Drop state' }));
      await user.click(await screen.findByRole('option', { name: 'Live' }));
      await waitFor(() => {
        expect(offerListUrls.some((u) => u.includes('state=live'))).toBe(true);
      });
    } finally {
      view?.qc.clear();
      view?.unmount();
      vi.useRealTimers();
    }
  });

  it('polls stock endpoint but does not re-poll fallback GET /api/offers/:id for deep-linked offers', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let view: ReturnType<typeof renderLiveStock> | undefined;
    try {
      let offerDetailCalls = 0;
      let stockCalls = 0;

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.startsWith('/api/offers?')) {
          return makeJsonResponse(200, {
            items: [OFFER_1],
            total: 1,
            page: 1,
            pageSize: 12,
            serverTime: '2026-12-11T01:00:00.000Z',
          });
        }
        if (url === `/api/offers/${DEEP_OFFER.id}`) {
          offerDetailCalls += 1;
          return makeJsonResponse(200, {
            offer: DEEP_OFFER,
            units: [],
            myUsage: null,
            serverTime: '2026-12-11T01:00:00.000Z',
          });
        }
        if (url === `/api/admin/offers/${DEEP_OFFER.id}/stock`) {
          stockCalls += 1;
          return makeJsonResponse(200, {
            offerId: DEEP_OFFER.id,
            stockType: 'pooled',
            total: 200,
            available: 150 - (stockCalls - 1),
            reserved: 25 + (stockCalls - 1),
            sold: 25,
            dropState: 'live',
            reconcile: { ok: true, diffs: [] },
            serverTime: '2026-12-11T01:00:00.000Z',
          });
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      });

      view = renderLiveStock(`/admin/stock?offerId=${DEEP_OFFER.id}`);

      expect(await screen.findByRole('heading', { name: 'Deep Link Relic' })).toBeInTheDocument();
      expect(screen.getByText('Reconciled')).toBeInTheDocument();
      expect(offerDetailCalls).toBe(1);
      expect(stockCalls).toBe(1);

      await vi.advanceTimersByTimeAsync(4_500);
      await waitFor(() => {
        expect(stockCalls).toBeGreaterThanOrEqual(3);
      });
      expect(offerDetailCalls).toBe(1);
      expect(screen.getByRole('progressbar', { name: 'Stock availability' })).not.toHaveAttribute(
        'aria-valuenow',
        '150',
      );
    } finally {
      view?.qc.clear();
      view?.unmount();
      vi.useRealTimers();
    }
  });

  it.each([
    { status: 400, code: 'VALIDATION_FAILED', message: 'Invalid offerId UUID' },
    { status: 404, code: 'NOT_FOUND', message: 'Offer not found' },
  ])(
    'stops 2s polling on terminal $status error and allows manual Retry',
    async ({ status, code, message }) => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      let view: ReturnType<typeof renderLiveStock> | undefined;
      try {
        const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
        let stockCalls = 0;

        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
          const url = typeof input === 'string' ? input : input.toString();
          if (url.startsWith('/api/offers?')) {
            return makeJsonResponse(200, {
              items: [OFFER_1],
              total: 1,
              page: 1,
              pageSize: 12,
              serverTime: '2026-12-11T01:00:00.000Z',
            });
          }
          if (url === `/api/admin/offers/${OFFER_1.id}/stock`) {
            stockCalls += 1;
            return makeJsonResponse(status, {
              code,
              message,
              requestId: `req-stock-${status}`,
            });
          }
          throw new Error(`Unexpected fetch URL: ${url}`);
        });

        view = renderLiveStock();

        expect(await screen.findByText('Unable to load live stock')).toBeInTheDocument();
        expect(screen.getByText(message)).toBeInTheDocument();
        expect(screen.getByText(`Request ID: req-stock-${status}`)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
        expect(stockCalls).toBe(1);

        await vi.advanceTimersByTimeAsync(4_500);
        expect(stockCalls).toBe(1);
        expect(screen.getByText('Unable to load live stock')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: 'Retry' }));
        await waitFor(() => {
          expect(stockCalls).toBe(2);
        });
      } finally {
        view?.qc.clear();
        view?.unmount();
        vi.useRealTimers();
      }
    },
  );

  it('continues 2s polling after transient 503 error and recovers automatically', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let view: ReturnType<typeof renderLiveStock> | undefined;
    try {
      let stockCalls = 0;

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.startsWith('/api/offers?')) {
          return makeJsonResponse(200, {
            items: [OFFER_1],
            total: 1,
            page: 1,
            pageSize: 12,
            serverTime: '2026-12-11T01:00:00.000Z',
          });
        }
        if (url === `/api/admin/offers/${OFFER_1.id}/stock`) {
          stockCalls += 1;
          if (stockCalls === 1) {
            return makeJsonResponse(503, {
              code: 'SERVER_BUSY',
              message: 'Lock timeout on stock snapshot',
              requestId: 'req-stock-503',
            });
          }
          return makeJsonResponse(200, {
            offerId: OFFER_1.id,
            stockType: 'numbered',
            total: 100,
            available: 70,
            reserved: 10,
            sold: 20,
            dropState: 'live',
            reconcile: { ok: true, diffs: [] },
            serverTime: '2026-12-11T01:00:02.000Z',
          });
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      });

      view = renderLiveStock();

      expect(await screen.findByText('Unable to load live stock')).toBeInTheDocument();
      expect(stockCalls).toBe(1);

      await vi.advanceTimersByTimeAsync(2_100);
      await waitFor(() => {
        expect(stockCalls).toBeGreaterThanOrEqual(2);
      });
      expect(await screen.findByText('Reconciled')).toBeInTheDocument();
    } finally {
      view?.qc.clear();
      view?.unmount();
      vi.useRealTimers();
    }
  });
});
