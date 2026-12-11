import { QueryClient } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppProviders } from '../src/App.js';
import { AppShellLayout } from '../src/components/ui/AppShellLayout.js';

function makeJsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'x-request-id': 'req-nav-1' },
  });
}

function PathProbe() {
  const loc = useLocation();
  return <div data-testid="nav-path">{`${loc.pathname}${loc.search}`}</div>;
}

function renderShell(initialEntry = '/offers/123?tab=1') {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

  return {
    qc,
    ...render(
      <AppProviders queryClient={qc}>
        <MemoryRouter initialEntries={[initialEntry]}>
          <AppShellLayout>
            <Routes>
              <Route path="*" element={<PathProbe />} />
            </Routes>
          </AppShellLayout>
        </MemoryRouter>
      </AppProviders>,
    ),
  };
}

describe('AppShellLayout', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('hides Back Office link for unauthenticated guests and preserves ?next= on Sign in link', async () => {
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

    renderShell('/offers/abc?foo=bar');

    const signInLink = await screen.findByRole('link', { name: 'Sign in' });
    expect(signInLink).toHaveAttribute('href', '/login?next=%2Foffers%2Fabc%3Ffoo%3Dbar');
    expect(screen.queryByRole('link', { name: 'Back Office' })).not.toBeInTheDocument();
  });

  it('keeps the current /login path and query on the header Sign in link instead of nesting ?next=%2Flogin', async () => {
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

    renderShell('/login?next=%2Forders');

    const signInLink = await screen.findByRole('link', { name: 'Sign in' });
    expect(signInLink).toHaveAttribute('href', '/login?next=%2Forders');
  });

  it('hides Back Office link for player role and allows Sign out to clear session', async () => {
    const user = userEvent.setup();
    let loggedIn = true;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        if (loggedIn) {
          return makeJsonResponse(200, {
            user: {
              id: '11111111-1111-4111-8111-111111111111',
              username: 'player1',
              displayName: 'Aria Vance',
              role: 'player',
            },
          });
        }
        return makeJsonResponse(401, {
          code: 'UNAUTHORIZED',
          message: 'Authentication required',
          requestId: 'req-401',
        });
      }
      if (url === '/api/auth/logout') {
        loggedIn = false;
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    renderShell('/orders');

    expect(await screen.findByText('Aria Vance')).toBeInTheDocument();
    expect(screen.getByText('PLAYER')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Back Office' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Sign out' }));

    await waitFor(() => {
      expect(screen.getByTestId('nav-path')).toHaveTextContent('/');
      expect(screen.getByRole('link', { name: 'Sign in' })).toBeInTheDocument();
    });
  });

  it('shows Back Office link for admin role', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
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

    renderShell('/');

    expect(await screen.findByText('Vault Operator')).toBeInTheDocument();
    expect(screen.getByText('ADMIN')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back Office' })).toHaveAttribute('href', '/admin');
  });
});
