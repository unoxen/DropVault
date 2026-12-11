import { QueryClient } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppProviders } from '../src/App.js';
import { queryKeys } from '../src/api/queries.js';
import { AdminCreateDropPage } from '../src/pages/admin/AdminCreateDropPage.js';

const GAME_ID = '11111111-1111-4111-8111-111111111111';
const CREATED_OFFER_ID = 'aaaa1111-1111-4111-8111-111111111111';

const GAMES_RESPONSE = {
  games: [
    { id: GAME_ID, slug: 'aether-rift', name: 'Aether Rift' },
    { id: '22222222-2222-4222-8222-222222222222', slug: 'chrono-forge', name: 'Chrono Forge' },
  ],
  categories: ['currency_pack', 'skin', 'bundle', 'battle_pass'],
};

function makeJsonResponse(status: number, body: unknown, requestId = 'req-create-1'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'x-request-id': requestId },
  });
}

function StockDestinationProbe() {
  const loc = useLocation();
  return <div data-testid="stock-dest">{`${loc.pathname}${loc.search}`}</div>;
}

function renderCreateDrop(qc?: QueryClient) {
  const client =
    qc ??
    new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

  return {
    qc: client,
    ...render(
      <AppProviders queryClient={client}>
        <MemoryRouter initialEntries={['/admin/drops/new']}>
          <Routes>
            <Route path="/admin/drops/new" element={<AdminCreateDropPage />} />
            <Route path="/admin/stock" element={<StockDestinationProbe />} />
          </Routes>
        </MemoryRouter>
      </AppProviders>,
    ),
  };
}

describe('AdminCreateDropPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('validates endsAt <= opensAt, numbered stock > 10000, and int4 max client-side without calling POST /api/admin/offers', async () => {
    const user = userEvent.setup();
    const postSpy = vi.fn();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/games') {
        return makeJsonResponse(200, GAMES_RESPONSE);
      }
      if (url === '/api/admin/offers') {
        postSpy(init);
        return makeJsonResponse(500, {
          code: 'INTERNAL',
          message: 'Should not be called',
          requestId: 'x',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const { qc } = renderCreateDrop();
    qc.setQueryData(queryKeys.offers({}), {
      items: [],
      total: 0,
      page: 1,
      pageSize: 24,
      serverTime: '2026-12-11T00:00:00.000Z',
    });

    // Wait for games to load
    const gameInput = await screen.findByPlaceholderText('Select a game');
    await user.click(gameInput);
    await user.click(await screen.findByRole('option', { name: 'Aether Rift' }));

    await user.type(screen.getByLabelText(/Title/i), 'Dragon Vault Key');

    // 1. Test endsAt <= opensAt using DateTimeRangeFilter (same minute -> from === to)
    await user.click(screen.getByRole('button', { name: /Select opening and closing times/i }));
    const dialog = screen.getByRole('dialog', { name: 'Drop window range' });
    await user.click(within(dialog).getByRole('button', { name: /^[A-Za-z]+ 10, \d{4}$/ }));
    await user.click(within(dialog).getByRole('button', { name: /From \(start\)/i }));
    await user.click(within(dialog).getByRole('button', { name: 'From hour 12' }));
    await user.click(within(dialog).getByRole('button', { name: 'From minute 00' }));
    await user.click(within(dialog).getByRole('button', { name: /To \(end\)/i }));
    await user.click(within(dialog).getByRole('button', { name: /^[A-Za-z]+ 10, \d{4}$/ }));
    await user.click(within(dialog).getByRole('button', { name: 'To hour 12' }));
    await user.click(within(dialog).getByRole('button', { name: 'To minute 00' }));
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }));

    await user.click(screen.getByRole('button', { name: 'Create drop' }));
    expect(await screen.findByText(/endsAt must be after opensAt/i)).toBeInTheDocument();
    expect(postSpy).not.toHaveBeenCalled();

    // Fix window via quick preset
    await user.click(screen.getByRole('button', { name: 'Live now · 24h' }));

    // 2. Test numbered totalStock > 10,000
    await user.click(screen.getByRole('radio', { name: 'Numbered' }));
    const stockInput = screen.getByLabelText(/Total stock/i);
    await user.clear(stockInput);
    await user.type(stockInput, '10001');

    await user.click(screen.getByRole('button', { name: 'Create drop' }));
    expect(
      await screen.findByText(/totalStock for numbered offers cannot exceed 10000/i),
    ).toBeInTheDocument();
    expect(postSpy).not.toHaveBeenCalled();

    // 3. Test priceCents * min(perPlayerLimit, totalStock) > PG_INT4_MAX
    await user.clear(stockInput);
    await user.type(stockInput, '1000');
    const limitInput = screen.getByLabelText(/Per-player limit/i);
    await user.clear(limitInput);
    await user.type(limitInput, '1000');
    const priceInput = screen.getByLabelText(/Price \(USD\)/i);
    await user.clear(priceInput);
    await user.type(priceInput, '100000');

    await user.click(screen.getByRole('button', { name: 'Create drop' }));
    expect(await screen.findByText(/Maximum order amount exceeds int4 limit/i)).toBeInTheDocument();
    expect(postSpy).not.toHaveBeenCalled();
  });

  it('submits a valid numbered drop with exact JSON payload and navigates to /admin/stock?offerId=<created.id>', async () => {
    const user = userEvent.setup();
    let capturedBody: Record<string, unknown> | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/games') {
        return makeJsonResponse(200, GAMES_RESPONSE);
      }
      if (url === '/api/admin/offers' && init?.method === 'POST') {
        capturedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return makeJsonResponse(201, {
          id: CREATED_OFFER_ID,
          gameId: GAME_ID,
          gameSlug: 'aether-rift',
          gameName: 'Aether Rift',
          title: String(capturedBody.title),
          description: String(capturedBody.description),
          category: capturedBody.category,
          priceCents: capturedBody.priceCents,
          stockType: capturedBody.stockType,
          totalStock: capturedBody.totalStock,
          availableCount: capturedBody.totalStock,
          reservedCount: 0,
          soldCount: 0,
          perPlayerLimit: capturedBody.perPlayerLimit,
          opensAt: capturedBody.opensAt,
          endsAt: capturedBody.endsAt,
          dropState: 'live',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const { qc } = renderCreateDrop();
    qc.setQueryData(queryKeys.offers({}), {
      items: [],
      total: 0,
      page: 1,
      pageSize: 24,
      serverTime: '2026-12-11T00:00:00.000Z',
    });

    await user.click(await screen.findByPlaceholderText('Select a game'));
    await user.click(await screen.findByRole('option', { name: 'Aether Rift' }));

    await user.click(screen.getByRole('textbox', { name: /Category/i }));
    await user.click(await screen.findByRole('option', { name: 'Skin' }));

    await user.type(screen.getByLabelText(/Title/i), 'Obsidian Collector Skin');
    await user.type(screen.getByLabelText(/Description/i), 'Serial #1-#25');
    await user.click(screen.getByRole('radio', { name: 'Numbered' }));

    const stockInput = screen.getByLabelText(/Total stock/i);
    await user.clear(stockInput);
    await user.type(stockInput, '25');

    const limitInput = screen.getByLabelText(/Per-player limit/i);
    await user.clear(limitInput);
    await user.type(limitInput, '3');

    const priceInput = screen.getByLabelText(/Price \(USD\)/i);
    await user.clear(priceInput);
    await user.type(priceInput, '49.95');

    await user.click(screen.getByRole('button', { name: 'Live now · 24h' }));
    await user.click(screen.getByRole('button', { name: 'Create drop' }));

    await waitFor(() => {
      expect(screen.getByTestId('stock-dest')).toHaveTextContent(
        `/admin/stock?offerId=${CREATED_OFFER_ID}`,
      );
    });

    expect(capturedBody).toMatchObject({
      gameId: GAME_ID,
      title: 'Obsidian Collector Skin',
      description: 'Serial #1-#25',
      category: 'skin',
      priceCents: 4995,
      stockType: 'numbered',
      totalStock: 25,
      perPlayerLimit: 3,
    });
    expect(Date.parse(String(capturedBody!.endsAt))).toBeGreaterThan(
      Date.parse(String(capturedBody!.opensAt)),
    );
    expect(qc.getQueryState(queryKeys.offers({}))?.isInvalidated).toBe(true);
  });

  it('surfaces GET /api/games failure via DvAlert', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/games') {
        return makeJsonResponse(
          503,
          {
            code: 'SERVER_BUSY',
            message: 'Games catalog unavailable',
            requestId: 'req-games-503',
          },
          'req-games-503',
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderCreateDrop();

    expect(await screen.findByText('Failed to load games')).toBeInTheDocument();
    expect(screen.getByText('Games catalog unavailable')).toBeInTheDocument();
    expect(screen.getByText('Request ID: req-games-503')).toBeInTheDocument();
  });

  it('disables submit button while pending and surfaces server 400/503 error with requestId via DvAlert', async () => {
    const user = userEvent.setup();
    let resolvePost!: (res: Response) => void;
    let callCount = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/games') {
        return makeJsonResponse(200, GAMES_RESPONSE);
      }
      if (url === '/api/admin/offers' && init?.method === 'POST') {
        callCount += 1;
        if (callCount === 1) {
          return new Promise<Response>((resolve) => {
            resolvePost = resolve;
          });
        }
        return makeJsonResponse(
          400,
          {
            code: 'VALIDATION_FAILED',
            message: 'Unknown gameId',
            requestId: 'req-create-400',
          },
          'req-create-400',
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const { qc } = renderCreateDrop();
    qc.setQueryData(queryKeys.offers({}), {
      items: [],
      total: 0,
      page: 1,
      pageSize: 24,
      serverTime: '2026-12-11T00:00:00.000Z',
    });

    await user.click(await screen.findByPlaceholderText('Select a game'));
    await user.click(await screen.findByRole('option', { name: 'Aether Rift' }));
    await user.type(screen.getByLabelText(/Title/i), 'Busy Drop');
    await user.click(screen.getByRole('button', { name: 'Opens in 5m · 2h' }));
    await user.click(screen.getByRole('button', { name: 'Create drop' }));

    const pendingBtn = await screen.findByRole('button', { name: /Creating drop/i });
    expect(pendingBtn).toBeDisabled();

    resolvePost(
      makeJsonResponse(
        503,
        {
          code: 'SERVER_BUSY',
          message: 'Pool busy',
          requestId: 'req-create-503',
        },
        'req-create-503',
      ),
    );

    expect(await screen.findByText('Failed to create drop')).toBeInTheDocument();
    expect(screen.getByText('Pool busy')).toBeInTheDocument();
    expect(screen.getByText('Request ID: req-create-503')).toBeInTheDocument();

    // Retry and receive 400
    await user.click(screen.getByRole('button', { name: 'Create drop' }));
    expect(await screen.findByText('Unknown gameId')).toBeInTheDocument();
    expect(screen.getByText('Request ID: req-create-400')).toBeInTheDocument();
  });
});
