import {
  OrderStatus,
  PayStatus,
  type CreateOfferRequest,
  type LoginRequest,
  type ReserveOfferRequest,
} from '@dropvault/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, apiClient, type AdminOrdersParams, type OfferCatalogParams } from './client.js';

export const queryKeys = {
  health: ['health'] as const,
  me: ['me'] as const,
  games: ['games'] as const,
  offers: (filters: OfferCatalogParams) => ['offers', filters] as const,
  offersRoot: ['offers'] as const,
  offer: (id: string) => ['offer', id] as const,
  orders: ['orders'] as const,
  order: (id: string) => ['order', id] as const,
  receipt: (id: string) => ['receipt', id] as const,
  adminOfferStock: (offerId: string) => ['admin', 'offerStock', offerId] as const,
  adminOrdersRoot: ['admin', 'orders'] as const,
  adminOrders: (filters: AdminOrdersParams) => ['admin', 'orders', filters] as const,
};

export function useMeQuery() {
  return useQuery({
    queryKey: queryKeys.me,
    queryFn: () => apiClient.getMe(),
    staleTime: 0,
    retry: false,
  });
}

export function useGamesQuery() {
  return useQuery({
    queryKey: queryKeys.games,
    queryFn: () => apiClient.getGames(),
    staleTime: 5 * 60_000,
  });
}

export function useOffersQuery(filters: OfferCatalogParams) {
  return useQuery({
    queryKey: queryKeys.offers(filters),
    queryFn: () => apiClient.getOffers(filters),
    staleTime: 5_000,
    placeholderData: keepPreviousData,
  });
}

export function useOfferQuery(
  id: string | undefined,
  options?: { refetchInterval?: number | false },
) {
  const interval = options?.refetchInterval ?? 2_000;
  return useQuery({
    queryKey: queryKeys.offer(id ?? ''),
    queryFn: () => apiClient.getOffer(id!),
    enabled: Boolean(id),
    staleTime: 0,
    refetchInterval:
      interval === false
        ? false
        : (query) => {
            const err = query.state.error;
            if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
              return false;
            }
            return interval;
          },
  });
}

export function useOrdersQuery(enabled = true) {
  return useQuery({
    queryKey: queryKeys.orders,
    queryFn: () => apiClient.getOrders(),
    enabled,
    staleTime: 0,
  });
}

export function useOrderQuery(id: string | undefined, enabled = true) {
  return useQuery({
    queryKey: queryKeys.order(id ?? ''),
    queryFn: () => apiClient.getOrder(id!),
    enabled: Boolean(id) && enabled,
    staleTime: 0,
    refetchInterval: (query) => {
      const err = query.state.error;
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
        return false;
      }
      const order = query.state.data?.order;
      if (!order) return false;
      if (
        order.status === OrderStatus.RESERVED ||
        order.paymentStatus === PayStatus.PENDING ||
        order.paymentStatus === PayStatus.REFUND_PENDING
      ) {
        return 1_000;
      }
      return false;
    },
  });
}

export function useReceiptQuery(receiptId: string | null | undefined) {
  return useQuery({
    queryKey: queryKeys.receipt(receiptId ?? ''),
    queryFn: () => apiClient.getReceipt(receiptId!),
    enabled: Boolean(receiptId),
    staleTime: 0,
  });
}

export function useLoginMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: LoginRequest) => apiClient.login(body),
    onSuccess: (res) => {
      qc.clear();
      qc.setQueryData(queryKeys.me, res.user);
    },
  });
}

export function useLogoutMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.logout(),
    onSuccess: () => {
      qc.clear();
      qc.setQueryData(queryKeys.me, null);
    },
  });
}

export function useReserveMutation(offerId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: { body: ReserveOfferRequest; idempotencyKey: string }) =>
      apiClient.reserveOffer(offerId, args.body, args.idempotencyKey),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.offer(offerId) });
      void qc.invalidateQueries({ queryKey: queryKeys.offersRoot });
      void qc.invalidateQueries({ queryKey: queryKeys.orders });
    },
  });
}

export function useCheckoutMutation(orderId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.checkoutOrder(orderId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.order(orderId) });
      void qc.invalidateQueries({ queryKey: queryKeys.orders });
    },
  });
}

export function useClaimGiftMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (token: string) => apiClient.claimGift(token),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: queryKeys.orders });
      void qc.invalidateQueries({ queryKey: queryKeys.order(res.orderId) });
    },
  });
}

export function useCreateAdminOfferMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateOfferRequest) => apiClient.createAdminOffer(body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.offersRoot });
    },
  });
}

export function useAdminOfferStockQuery(offerId: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: queryKeys.adminOfferStock(offerId ?? ''),
    queryFn: () => apiClient.getAdminOfferStock(offerId!),
    enabled: Boolean(offerId) && enabled,
    staleTime: 0,
    refetchInterval: (query) => {
      const err = query.state.error;
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
        return false;
      }
      return 2_000;
    },
  });
}

export function useAdminOrdersQuery(filters: AdminOrdersParams, enabled = true) {
  return useQuery({
    queryKey: queryKeys.adminOrders(filters),
    queryFn: () => apiClient.getAdminOrders(filters),
    enabled,
    staleTime: 0,
    placeholderData: keepPreviousData,
  });
}
