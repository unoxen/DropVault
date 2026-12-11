import { QueryClient } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppProviders } from '../src/App.js';
import { GiftClaimPage } from '../src/pages/GiftClaimPage.js';

const AUTH_USER = {
  id: '11111111-1111-4111-8111-111111111111',
  username: 'player2',
  displayName: 'Bram Mercer',
  role: 'player' as const,
};

const CLAIM_SUCCESS_RESPONSE = {
  orderId: '22222222-2222-4222-8222-222222222222',
  receiptId: 'rcpt_gift_token_abc123',
  claimedAt: '2026-12-10T12:00:00.000Z',
  receipt: {
    receiptId: 'rcpt_gift_token_abc123',
    qrPayload: 'rcpt_gift_token_abc123',
    orderId: '22222222-2222-4222-8222-222222222222',
    offerId: '33333333-3333-4333-8333-333333333333',
    offerTitle: 'Obsidian Founder Crate',
    gameName: 'Aether Rift',
    stockType: 'numbered',
    quantity: 1,
    serials: [7],
    amountCents: 1999,
    confirmedAt: '2026-12-10T11:55:00.000Z',
    recipient: {
      id: AUTH_USER.id,
      username: AUTH_USER.username,
      displayName: AUTH_USER.displayName,
    },
    isGift: true,
    giftedBy: {
      username: 'player1',
      displayName: 'Aria Vance',
    },
  },
};

function makeJsonResponse(status: number, body: unknown, requestId = 'req-test-123'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'x-request-id': requestId,
    },
  });
}

function LoginRouteProbe() {
  const loc = useLocation();
  return <div data-testid="login-target">{`${loc.pathname}${loc.search}`}</div>;
}

function renderGiftRoute(initialEntry: string) {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return render(
    <StrictMode>
      <AppProviders queryClient={qc}>
        <MemoryRouter initialEntries={[initialEntry]}>
          <Routes>
            <Route path="/gift/:token" element={<GiftClaimPage />} />
            <Route path="/login" element={<LoginRouteProbe />} />
            <Route path="/orders" element={<div>My purchases page</div>} />
          </Routes>
        </MemoryRouter>
      </AppProviders>
    </StrictMode>,
  );
}

describe('GiftClaimPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('never calls POST /api/gifts/claim on mount inside StrictMode; claims only when Open gift is clicked', async () => {
    const user = userEvent.setup();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return makeJsonResponse(200, { user: AUTH_USER });
      }
      if (url === '/api/gifts/claim') {
        return makeJsonResponse(200, CLAIM_SUCCESS_RESPONSE);
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderGiftRoute('/gift/secret-gift-tok');

    const openBtn = await screen.findByRole('button', { name: 'Open gift' });
    expect(openBtn).toBeEnabled();

    // Critical invariant: StrictMode double-mount must make ZERO claim calls before user clicks
    const claimCallsBeforeClick = fetchSpy.mock.calls.filter(
      ([u]) => String(u) === '/api/gifts/claim',
    );
    expect(claimCallsBeforeClick).toHaveLength(0);

    await user.click(openBtn);

    expect(await screen.findByText('Gift unlocked!')).toBeInTheDocument();
    expect(screen.getByText('rcpt_gift_token_abc123')).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: 'Receipt QR code for rcpt_gift_token_abc123' }),
    ).toBeInTheDocument();

    const claimCallsAfterClick = fetchSpy.mock.calls.filter(
      ([u]) => String(u) === '/api/gifts/claim',
    );
    expect(claimCallsAfterClick).toHaveLength(1);
    expect(JSON.parse(String(claimCallsAfterClick[0]![1]?.body))).toEqual({
      token: 'secret-gift-tok',
    });
  });

  it('shows link to My Purchases on 409 ALREADY_CLAIMED', async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return makeJsonResponse(200, { user: AUTH_USER });
      }
      if (url === '/api/gifts/claim') {
        return makeJsonResponse(409, {
          code: 'ALREADY_CLAIMED',
          message: 'Gift has already been claimed',
          requestId: 'req-409-id',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderGiftRoute('/gift/already-used-tok');

    await user.click(await screen.findByRole('button', { name: 'Open gift' }));

    expect(await screen.findByText(/already opened this gift/i)).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Go to My Purchases' });
    expect(link).toHaveAttribute('href', '/orders');
  });

  it('shows generic invalid/expired panel with requestId on 404 GIFT_LINK_INVALID', async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return makeJsonResponse(200, { user: AUTH_USER });
      }
      if (url === '/api/gifts/claim') {
        return makeJsonResponse(404, {
          code: 'GIFT_LINK_INVALID',
          message: 'Gift link is invalid or expired',
          requestId: '77777777-7777-4777-8777-777777777777',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderGiftRoute('/gift/wrong-recipient-tok');

    await user.click(await screen.findByRole('button', { name: 'Open gift' }));

    expect(
      await screen.findByText(/invalid, expired, or belongs to a different account/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Request ID: 77777777-7777-4777-8777-777777777777'),
    ).toBeInTheDocument();
  });

  it('redirects unauthenticated viewers to /login?next=%2Fgift%2F<token>', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return makeJsonResponse(401, {
          code: 'UNAUTHORIZED',
          message: 'Authentication required',
          requestId: 'req-401',
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderGiftRoute('/gift/tok-needs-login');

    await waitFor(() => {
      expect(screen.getByTestId('login-target')).toHaveTextContent(
        '/login?next=%2Fgift%2Ftok-needs-login',
      );
    });
  });

  it('disables Open gift button while claim request is pending to prevent double submission', async () => {
    const user = userEvent.setup();
    let resolveClaim!: (res: Response) => void;
    const claimPromise = new Promise<Response>((resolve) => {
      resolveClaim = resolve;
    });

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return Promise.resolve(makeJsonResponse(200, { user: AUTH_USER }));
      }
      if (url === '/api/gifts/claim') {
        return claimPromise;
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderGiftRoute('/gift/pending-tok');

    const openBtn = await screen.findByRole('button', { name: 'Open gift' });
    await user.click(openBtn);

    await waitFor(() => {
      expect(openBtn).toBeDisabled();
    });
    await user.click(openBtn);

    const claimCalls = fetchSpy.mock.calls.filter(([u]) => String(u) === '/api/gifts/claim');
    expect(claimCalls).toHaveLength(1);

    resolveClaim(makeJsonResponse(200, CLAIM_SUCCESS_RESPONSE));
    expect(await screen.findByText('Gift unlocked!')).toBeInTheDocument();
  });

  it('resets claimMutation state when navigating to a new :token without auto-claiming', async () => {
    const user = userEvent.setup();
    const claimedTokens: string[] = [];

    function GiftRouteWithNav() {
      const navigate = useNavigate();
      return (
        <>
          <GiftClaimPage />
          <button type="button" onClick={() => navigate('/gift/token-b')}>
            Next gift
          </button>
        </>
      );
    }

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return makeJsonResponse(200, { user: AUTH_USER });
      }
      if (url === '/api/gifts/claim') {
        const body = JSON.parse(String(init?.body)) as { token: string };
        claimedTokens.push(body.token);
        if (body.token === 'token-a') {
          return makeJsonResponse(404, {
            code: 'GIFT_LINK_INVALID',
            message: 'Gift link is invalid or expired',
            requestId: 'req-tok-a-404',
          });
        }
        return makeJsonResponse(200, CLAIM_SUCCESS_RESPONSE);
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    render(
      <AppProviders queryClient={qc}>
        <MemoryRouter initialEntries={['/gift/token-a']}>
          <Routes>
            <Route path="/gift/:token" element={<GiftRouteWithNav />} />
            <Route path="/login" element={<LoginRouteProbe />} />
            <Route path="/orders" element={<div>My purchases page</div>} />
          </Routes>
        </MemoryRouter>
      </AppProviders>,
    );

    await user.click(await screen.findByRole('button', { name: 'Open gift' }));
    expect(
      await screen.findByText(/invalid, expired, or belongs to a different account/i),
    ).toBeInTheDocument();
    expect(claimedTokens).toEqual(['token-a']);

    await user.click(screen.getByRole('button', { name: 'Next gift' }));

    const freshOpenBtn = await screen.findByRole('button', { name: 'Open gift' });
    expect(freshOpenBtn).toBeEnabled();
    expect(
      screen.queryByText(/invalid, expired, or belongs to a different account/i),
    ).not.toBeInTheDocument();
    expect(claimedTokens).toEqual(['token-a']);

    await user.click(freshOpenBtn);
    expect(await screen.findByText('Gift unlocked!')).toBeInTheDocument();
    expect(claimedTokens).toEqual(['token-a', 'token-b']);
  });

  it('shows SessionErrorCard with Retry instead of redirecting to /login on 503 /api/auth/me', async () => {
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
              message: 'Service temporarily unavailable',
              requestId: 'req-gift-me-503',
            },
            'req-gift-me-503',
          );
        }
        return makeJsonResponse(200, { user: AUTH_USER });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderGiftRoute('/gift/tok-503');

    expect(await screen.findByText('Unable to verify session')).toBeInTheDocument();
    expect(screen.getByText('Service temporarily unavailable')).toBeInTheDocument();
    expect(screen.getByText('Request ID: req-gift-me-503')).toBeInTheDocument();
    expect(screen.queryByTestId('login-target')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('button', { name: 'Open gift' })).toBeInTheDocument();
    expect(meCalls).toBe(2);
  });

  it('keeps Open gift retry button on transient 503 SERVER_BUSY and recovers on retry', async () => {
    const user = userEvent.setup();
    let claimCalls = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return makeJsonResponse(200, { user: AUTH_USER });
      }
      if (url === '/api/gifts/claim') {
        claimCalls += 1;
        if (claimCalls === 1) {
          return makeJsonResponse(
            503,
            {
              code: 'SERVER_BUSY',
              message: 'Service temporarily busy, please retry',
              requestId: 'req-gift-claim-503',
            },
            'req-gift-claim-503',
          );
        }
        return makeJsonResponse(200, CLAIM_SUCCESS_RESPONSE);
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderGiftRoute('/gift/transient-503-tok');

    await user.click(await screen.findByRole('button', { name: 'Open gift' }));

    expect(await screen.findByText('Service temporarily busy, please retry')).toBeInTheDocument();
    expect(screen.getByText('Request ID: req-gift-claim-503')).toBeInTheDocument();
    expect(
      screen.queryByText(/invalid, expired, or belongs to a different account/i),
    ).not.toBeInTheDocument();

    const retryBtn = screen.getByRole('button', { name: 'Open gift' });
    expect(retryBtn).toBeEnabled();

    await user.click(retryBtn);
    expect(await screen.findByText('Gift unlocked!')).toBeInTheDocument();
    expect(claimCalls).toBe(2);
  });

  it('shows error alert and keeps Open gift retry button on non-ApiError network failure', async () => {
    const user = userEvent.setup();
    let claimCalls = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return makeJsonResponse(200, { user: AUTH_USER });
      }
      if (url === '/api/gifts/claim') {
        claimCalls += 1;
        if (claimCalls === 1) {
          throw new TypeError('Failed to fetch');
        }
        return makeJsonResponse(200, CLAIM_SUCCESS_RESPONSE);
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderGiftRoute('/gift/network-err-tok');

    await user.click(await screen.findByRole('button', { name: 'Open gift' }));

    expect(await screen.findByText('Failed to fetch')).toBeInTheDocument();
    expect(
      screen.queryByText(/invalid, expired, or belongs to a different account/i),
    ).not.toBeInTheDocument();

    const retryBtn = screen.getByRole('button', { name: 'Open gift' });
    expect(retryBtn).toBeEnabled();

    await user.click(retryBtn);
    expect(await screen.findByText('Gift unlocked!')).toBeInTheDocument();
    expect(claimCalls).toBe(2);
  });
});
