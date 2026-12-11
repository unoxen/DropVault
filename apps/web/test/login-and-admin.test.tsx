import { QueryClient } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppProviders } from '../src/App.js';
import { AdminPlaceholderPage } from '../src/pages/AdminPlaceholderPage.js';
import { isSafeNextPath, LoginPage } from '../src/pages/LoginPage.js';

function makeJsonResponse(status: number, body: unknown, requestId = 'req-auth-1'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'x-request-id': requestId },
  });
}

function PathProbe({ label }: { label: string }) {
  const loc = useLocation();
  return <div data-testid={label}>{`${loc.pathname}${loc.search}`}</div>;
}

describe('isSafeNextPath', () => {
  it('allows relative paths and rejects open-redirect / protocol-relative / control-char payloads', () => {
    expect(isSafeNextPath('/orders')).toBe('/orders');
    expect(isSafeNextPath('/gift/tok123?foo=1')).toBe('/gift/tok123?foo=1');
    expect(isSafeNextPath(null)).toBe('/');
    expect(isSafeNextPath('')).toBe('/');
    expect(isSafeNextPath('https://evil.com')).toBe('/');
    expect(isSafeNextPath('//evil.com')).toBe('/');
    expect(isSafeNextPath('/\\evil.com')).toBe('/');
    expect(isSafeNextPath('/orders\nSet-Cookie: x=1')).toBe('/');
  });
});

describe('LoginPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('fills demo credentials, surfaces 401 error with requestId, and redirects safely on login', async () => {
    const user = userEvent.setup();
    let failLogin = true;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return makeJsonResponse(401, {
          code: 'UNAUTHORIZED',
          message: 'Authentication required',
          requestId: 'req-me-401',
        });
      }
      if (url === '/api/auth/login') {
        if (failLogin) {
          failLogin = false;
          return makeJsonResponse(
            401,
            {
              code: 'INVALID_CREDENTIALS',
              message: 'Invalid username or password',
              requestId: 'req-login-401',
            },
            'req-login-401',
          );
        }
        return makeJsonResponse(200, {
          user: {
            id: '11111111-1111-4111-8111-111111111111',
            username: 'player1',
            displayName: 'Aria Vance',
            role: 'player',
          },
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    render(
      <AppProviders queryClient={qc}>
        <MemoryRouter initialEntries={['/login?next=%2Forders']}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/orders" element={<PathProbe label="dest" />} />
          </Routes>
        </MemoryRouter>
      </AppProviders>,
    );

    const demoBtn = await screen.findByRole('button', { name: 'Player 1 (Aria Vance)' });
    expect(screen.getByRole('button', { name: 'Player 2 (Kai Mercer)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Player 3 (Nova Lin)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Player 4 (Rook Sterling)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Player 5 (Zara Kestrel)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Admin (Vault Operator)' })).toBeInTheDocument();
    await user.click(demoBtn);

    expect(screen.getByLabelText(/Username/i)).toHaveValue('player1');
    expect(screen.getByLabelText(/Password/i)).toHaveValue('player1234');

    const submitBtn = screen.getByRole('button', { name: 'Sign in' });
    await user.click(submitBtn);

    expect(await screen.findByText('Invalid username or password')).toBeInTheDocument();
    expect(screen.getByText('Request ID: req-login-401')).toBeInTheDocument();

    await user.click(submitBtn);
    await waitFor(() => {
      expect(screen.getByTestId('dest')).toHaveTextContent('/orders');
    });
  });

  it('ignores unsafe external ?next= on redirect after login', async () => {
    const user = userEvent.setup();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return makeJsonResponse(401, {
          code: 'UNAUTHORIZED',
          message: 'Authentication required',
          requestId: 'req-me-401',
        });
      }
      if (url === '/api/auth/login') {
        return makeJsonResponse(200, {
          user: {
            id: '11111111-1111-4111-8111-111111111111',
            username: 'player1',
            displayName: 'Aria Vance',
            role: 'player',
          },
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    render(
      <AppProviders queryClient={qc}>
        <MemoryRouter initialEntries={['/login?next=%2F%2Fevil.com']}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/" element={<PathProbe label="home-dest" />} />
          </Routes>
        </MemoryRouter>
      </AppProviders>,
    );

    await user.click(await screen.findByRole('button', { name: 'Player 1 (Aria Vance)' }));
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => {
      expect(screen.getByTestId('home-dest')).toHaveTextContent('/');
    });
  });
});

describe('AdminPlaceholderPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function renderAdmin(meResponse: Response) {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(meResponse);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    return render(
      <AppProviders queryClient={qc}>
        <MemoryRouter initialEntries={['/admin']}>
          <Routes>
            <Route path="/admin/*" element={<AdminPlaceholderPage />} />
            <Route path="/login" element={<PathProbe label="login-redirect" />} />
          </Routes>
        </MemoryRouter>
      </AppProviders>,
    );
  }

  it('redirects unauthenticated users to /login?next=%2Fadmin', async () => {
    renderAdmin(
      makeJsonResponse(401, {
        code: 'UNAUTHORIZED',
        message: 'Authentication required',
        requestId: 'req-401',
      }),
    );

    await waitFor(() => {
      expect(screen.getByTestId('login-redirect')).toHaveTextContent('/login?next=%2Fadmin');
    });
  });

  it('blocks non-admin players with 403 message', async () => {
    renderAdmin(
      makeJsonResponse(200, {
        user: {
          id: '11111111-1111-4111-8111-111111111111',
          username: 'player1',
          displayName: 'Aria Vance',
          role: 'player',
        },
      }),
    );

    expect(await screen.findByText('403 — Admin access required')).toBeInTheDocument();
  });

  it('allows admin users to view the Back Office placeholder', async () => {
    renderAdmin(
      makeJsonResponse(200, {
        user: {
          id: '00000000-0000-4000-8000-000000000001',
          username: 'admin',
          displayName: 'Vault Operator',
          role: 'admin',
        },
      }),
    );

    expect(await screen.findByText('Back Office')).toBeInTheDocument();
    expect(screen.getByText(/Back office UI is implemented in Step 8/i)).toBeInTheDocument();
  });

  it('shows SessionErrorCard with Retry instead of redirecting to /login when /api/auth/me returns 503', async () => {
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
              message: 'Database pool busy',
              requestId: 'req-admin-503',
            },
            'req-admin-503',
          );
        }
        return makeJsonResponse(200, {
          user: {
            id: '00000000-0000-4000-8000-000000000001',
            username: 'admin',
            displayName: 'Vault Operator',
            role: 'admin',
          },
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <AppProviders queryClient={qc}>
        <MemoryRouter initialEntries={['/admin']}>
          <Routes>
            <Route path="/admin/*" element={<AdminPlaceholderPage />} />
            <Route path="/login" element={<PathProbe label="login-redirect" />} />
          </Routes>
        </MemoryRouter>
      </AppProviders>,
    );

    expect(await screen.findByText('Unable to verify session')).toBeInTheDocument();
    expect(screen.getByText('Database pool busy')).toBeInTheDocument();
    expect(screen.getByText('Request ID: req-admin-503')).toBeInTheDocument();
    expect(screen.queryByTestId('login-redirect')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Back Office')).toBeInTheDocument();
    expect(meCalls).toBe(2);
  });
});
