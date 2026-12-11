import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { useState, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShellLayout } from './components/ui/AppShellLayout.js';
import { AdminCreateDropPage } from './pages/admin/AdminCreateDropPage.js';
import { AdminLayout } from './pages/admin/AdminLayout.js';
import { AdminLiveStockPage } from './pages/admin/AdminLiveStockPage.js';
import { AdminOrdersPage } from './pages/admin/AdminOrdersPage.js';
import { CatalogPage } from './pages/CatalogPage.js';
import { GiftClaimPage } from './pages/GiftClaimPage.js';
import { LoginPage } from './pages/LoginPage.js';
import { MyPurchasesPage } from './pages/MyPurchasesPage.js';
import { OfferDetailPage } from './pages/OfferDetailPage.js';
import { OrderDetailPage } from './pages/OrderDetailPage.js';
import { dropVaultTheme } from './theme/theme.js';

export function createAppQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: 1,
        refetchOnWindowFocus: false,
      },
    },
  });
}

export function AppRoutes() {
  return (
    <AppShellLayout>
      <Routes>
        <Route path="/" element={<CatalogPage />} />
        <Route path="/offers/:id" element={<OfferDetailPage />} />
        <Route path="/orders" element={<MyPurchasesPage />} />
        <Route path="/orders/:id" element={<OrderDetailPage />} />
        <Route path="/gift/:token" element={<GiftClaimPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<Navigate to="/admin/stock" replace />} />
          <Route path="stock" element={<AdminLiveStockPage />} />
          <Route path="drops/new" element={<AdminCreateDropPage />} />
          <Route path="orders" element={<AdminOrdersPage />} />
          <Route path="*" element={<Navigate to="/admin/stock" replace />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShellLayout>
  );
}

export function AppProviders({
  children,
  queryClient,
}: {
  children: ReactNode;
  queryClient?: QueryClient;
}) {
  const [defaultClient] = useState(createAppQueryClient);
  const client = queryClient ?? defaultClient;

  return (
    <QueryClientProvider client={client}>
      <MantineProvider theme={dropVaultTheme} defaultColorScheme="dark" forceColorScheme="dark">
        {children}
      </MantineProvider>
      {import.meta.env.DEV ? <ReactQueryDevtools initialIsOpen={false} /> : null}
    </QueryClientProvider>
  );
}

export function App() {
  return (
    <AppProviders>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AppProviders>
  );
}
