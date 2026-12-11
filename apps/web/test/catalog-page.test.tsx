import { QueryClient } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppProviders } from '../src/App.js';
import { CatalogPage } from '../src/pages/CatalogPage.js';

const GAMES_RESPONSE = {
  games: [
    {
      id: '11111111-1111-4111-8111-111111111111',
      slug: 'aether-rift',
      name: 'Aether Rift',
    },
    {
      id: '22222222-2222-4222-8222-222222222222',
      slug: 'chrono-forge',
      name: 'Chrono Forge',
    },
  ],
  categories: ['currency_pack', 'skin', 'bundle', 'battle_pass'],
};

const OFFER_LIVE = {
  id: 'aaaa1111-1111-4111-8111-111111111111',
  gameId: '11111111-1111-4111-8111-111111111111',
  gameSlug: 'aether-rift',
  gameName: 'Aether Rift',
  title: 'Obsidian Founder Crate',
  description: 'Limited numbered edition',
  category: 'bundle',
  priceCents: 1999,
  stockType: 'numbered',
  totalStock: 10,
  availableCount: 7,
  reservedCount: 1,
  soldCount: 2,
  perPlayerLimit: 2,
  opensAt: '2026-12-10T00:00:00.000Z',
  endsAt: '2026-12-15T00:00:00.000Z',
  dropState: 'live',
};

const OFFER_UPCOMING = {
  id: 'bbbb2222-2222-4222-8222-222222222222',
  gameId: '22222222-2222-4222-8222-222222222222',
  gameSlug: 'chrono-forge',
  gameName: 'Chrono Forge',
  title: 'Solaris Vanguard Skin',
  description: 'Upcoming drop',
  category: 'skin',
  priceCents: 1500,
  stockType: 'pooled',
  totalStock: 50,
  availableCount: 50,
  reservedCount: 0,
  soldCount: 0,
  perPlayerLimit: 1,
  opensAt: '2026-12-11T01:05:00.000Z',
  endsAt: '2026-12-15T00:00:00.000Z',
  dropState: 'upcoming',
};

function makeJsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'x-request-id': 'req-cat-1' },
  });
}

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="catalog-url">{`${loc.pathname}${loc.search}`}</div>;
}

function renderCatalog(initialEntry = '/') {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <AppProviders queryClient={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <LocationProbe />
        <Routes>
          <Route path="/" element={<CatalogPage />} />
          <Route path="/offers/:id" element={<div>Offer detail route</div>} />
        </Routes>
      </MemoryRouter>
    </AppProviders>,
  );
}

describe('CatalogPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('hydrates filters from URL params, filters by game slug, debounces search, resets page to 1, and resets cleanly', async () => {
    const user = userEvent.setup();
    const requestedUrls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/games') {
        return makeJsonResponse(200, GAMES_RESPONSE);
      }
      if (url.startsWith('/api/offers')) {
        requestedUrls.push(url);
        return makeJsonResponse(200, {
          items: url.includes('q=empty') ? [] : [OFFER_LIVE, OFFER_UPCOMING],
          total: url.includes('q=empty') ? 0 : 2,
          page: 1,
          pageSize: 24,
          serverTime: '2026-12-11T01:00:00.000Z',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderCatalog('/?game=aether-rift&state=live&page=3');

    expect(await screen.findByText('Obsidian Founder Crate')).toBeInTheDocument();
    expect(screen.getByText('Solaris Vanguard Skin')).toBeInTheDocument();
    expect(screen.getByText('Showing 1–2 of 2 drops')).toBeInTheDocument();
    // Upcoming drop shows 05:00 countdown synced to serverTime (01:05:00 - 01:00:00)
    expect(screen.getByText('05:00')).toBeInTheDocument();

    // Verify initial request passed game slug & state & page=3
    expect(requestedUrls[0]).toContain('game=aether-rift');
    expect(requestedUrls[0]).toContain('state=live');
    expect(requestedUrls[0]).toContain('page=3');

    // Type search query -> debounces into URL and resets page to 1
    const searchInput = screen.getByPlaceholderText('Search drops or games...');
    await user.type(searchInput, 'empty');

    await waitFor(() => {
      expect(requestedUrls.some((u) => u.includes('q=empty') && !u.includes('page=3'))).toBe(true);
    });
    expect(await screen.findByText('No drops match these filters')).toBeInTheDocument();
    expect(screen.getByTestId('catalog-url').textContent).toContain('q=empty');
    expect(screen.getByTestId('catalog-url').textContent).not.toContain('page=3');

    // Click "Reset all filters" in empty state -> clears URL params
    await user.click(screen.getByRole('button', { name: 'Reset all filters' }));
    await waitFor(() => {
      expect(screen.getByTestId('catalog-url').textContent).toBe('/');
    });
    expect(await screen.findByText('Obsidian Founder Crate')).toBeInTheDocument();
  });

  it('validates min/max price range and prevents sending invalid minPriceCents > maxPriceCents to API', async () => {
    const user = userEvent.setup();
    const requestedUrls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/games') {
        return makeJsonResponse(200, GAMES_RESPONSE);
      }
      if (url.startsWith('/api/offers')) {
        requestedUrls.push(url);
        return makeJsonResponse(200, {
          items: [OFFER_LIVE],
          total: 1,
          page: 1,
          pageSize: 24,
          serverTime: '2026-12-11T01:00:00.000Z',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderCatalog('/');
    await screen.findByText('Obsidian Founder Crate');

    const minInput = screen.getByLabelText('Min price ($)');
    const maxInput = screen.getByLabelText('Max price ($)');

    await user.type(minInput, '50');
    await user.type(maxInput, '10');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Min price must be less than or equal to max price.',
    );

    // Must never send minPriceCents=5000&maxPriceCents=1000 together
    for (const url of requestedUrls) {
      expect(url).not.toContain('minPriceCents=5000&maxPriceCents=1000');
    }

    // Invalid non-numeric input also surfaces validation alert
    await user.clear(minInput);
    await user.type(minInput, '-5');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Prices must be valid non-negative numbers.',
    );
  });

  it('supports pagination controls', async () => {
    const user = userEvent.setup();
    const requestedUrls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/games') {
        return makeJsonResponse(200, GAMES_RESPONSE);
      }
      if (url.startsWith('/api/offers')) {
        requestedUrls.push(url);
        const pageMatch = url.match(/page=(\d+)/);
        const pageNum = pageMatch ? Number(pageMatch[1]) : 1;
        return makeJsonResponse(200, {
          items: [OFFER_LIVE],
          total: 48,
          page: pageNum,
          pageSize: 24,
          serverTime: '2026-12-11T01:00:00.000Z',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderCatalog('/');
    await screen.findByText('Showing 1–24 of 48 drops');

    await user.click(screen.getByRole('button', { name: '2' }));
    await waitFor(() => {
      expect(requestedUrls.some((u) => u.includes('page=2'))).toBe(true);
    });
    expect(screen.getByTestId('catalog-url').textContent).toContain('page=2');
  });

  it('handles out-of-range page without inverted range and offers Go to page 1 preserving active filters', async () => {
    const user = userEvent.setup();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/games') {
        return makeJsonResponse(200, GAMES_RESPONSE);
      }
      if (url.startsWith('/api/offers')) {
        const isPage5 = url.includes('page=5');
        return makeJsonResponse(200, {
          items: isPage5 ? [] : [OFFER_LIVE],
          total: 12,
          page: isPage5 ? 5 : 1,
          pageSize: 24,
          serverTime: '2026-12-11T01:00:00.000Z',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderCatalog('/?game=aether-rift&page=5');

    expect(await screen.findByText('Showing 0 of 12 drops')).toBeInTheDocument();
    expect(screen.queryByText(/97–12/)).not.toBeInTheDocument();
    expect(screen.getByText('This page is out of range')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Go to page 1' }));

    expect(await screen.findByText('Obsidian Founder Crate')).toBeInTheDocument();
    expect(screen.getByTestId('catalog-url').textContent).toBe('/?game=aether-rift');
  });
});
