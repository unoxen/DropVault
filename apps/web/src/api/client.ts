import {
  AdminOrdersResponse,
  AuthResponse,
  CatalogResponse,
  CheckoutResponse,
  ClaimGiftResponse,
  ErrorBody,
  GamesResponse,
  HealthResponse,
  MyOrdersResponse,
  OfferDetailResponse,
  OfferStockResponse,
  OfferSummaryDto,
  OrderDetailResponse,
  ReceiptDto,
  ReserveOrderResponse,
  type AdminOrdersQuery,
  type AuthUser,
  type CatalogQuery,
  type CreateOfferRequest,
  type ErrorCode,
  type LoginRequest,
  type ReserveOfferRequest,
} from '@dropvault/shared';

interface SchemaParser<T> {
  safeParse(input: unknown): { success: true; data: T } | { success: false };
}

export type ApiErrorCode = ErrorCode | 'NETWORK_ERROR' | 'UNEXPECTED_ERROR';

export type OfferCatalogParams = Partial<CatalogQuery>;
export type AdminOrdersParams = Partial<AdminOrdersQuery>;

export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly requestId: string | null;

  constructor(
    status: number,
    code: ApiErrorCode,
    message: string,
    requestId: string | null = null,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  cache?: RequestCache;
}

function serializeCatalogQuery(params: OfferCatalogParams): string {
  const sp = new URLSearchParams();
  if (params.q !== undefined && params.q.trim() !== '') {
    sp.set('q', params.q.trim());
  }
  if (params.game && params.game.length > 0) {
    sp.set('game', params.game.join(','));
  }
  if (params.category && params.category.length > 0) {
    sp.set('category', params.category.join(','));
  }
  if (params.state && params.state.length > 0) {
    sp.set('state', params.state.join(','));
  }
  if (params.minPriceCents !== undefined) {
    sp.set('minPriceCents', String(params.minPriceCents));
  }
  if (params.maxPriceCents !== undefined) {
    sp.set('maxPriceCents', String(params.maxPriceCents));
  }
  if (params.opensFrom !== undefined && params.opensFrom !== '') {
    sp.set('opensFrom', params.opensFrom);
  }
  if (params.opensTo !== undefined && params.opensTo !== '') {
    sp.set('opensTo', params.opensTo);
  }
  if (params.sort !== undefined) {
    sp.set('sort', params.sort);
  }
  if (params.page !== undefined) {
    sp.set('page', String(params.page));
  }
  if (params.pageSize !== undefined) {
    sp.set('pageSize', String(params.pageSize));
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

export function serializeAdminOrdersQuery(params: AdminOrdersParams): string {
  const sp = new URLSearchParams();
  if (params.offerId !== undefined && params.offerId.trim() !== '') {
    sp.set('offerId', params.offerId.trim());
  }
  if (params.status !== undefined) {
    sp.set('status', params.status);
  }
  if (params.paymentStatus !== undefined) {
    sp.set('paymentStatus', params.paymentStatus);
  }
  if (params.page !== undefined) {
    sp.set('page', String(params.page));
  }
  if (params.pageSize !== undefined) {
    sp.set('pageSize', String(params.pageSize));
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

export function createApiClient(
  fetchImpl: FetchLike = (input, init) => globalThis.fetch(input, init),
) {
  async function request<T>(
    path: string,
    options: RequestOptions,
    schema: SchemaParser<T> | null,
  ): Promise<T> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...options.headers,
    };

    let bodyStr: string | undefined;
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      bodyStr = JSON.stringify(options.body);
    }

    let res: Response;
    try {
      res = await fetchImpl(path, {
        method: options.method ?? 'GET',
        credentials: 'same-origin',
        cache: options.cache ?? 'no-store',
        headers,
        body: bodyStr,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error';
      throw new ApiError(0, 'NETWORK_ERROR', msg, null);
    }

    const headerRequestId = res.headers.get('x-request-id');

    if (!res.ok) {
      let json: unknown = null;
      try {
        json = await res.json();
      } catch {
        json = null;
      }

      const parsedErr = ErrorBody.safeParse(json);
      if (parsedErr.success) {
        throw new ApiError(
          res.status,
          parsedErr.data.code,
          parsedErr.data.message,
          parsedErr.data.requestId,
        );
      }

      throw new ApiError(
        res.status,
        'UNEXPECTED_ERROR',
        `Request failed with status ${res.status}`,
        headerRequestId,
      );
    }

    if (res.status === 204 || schema === null) {
      return undefined as T;
    }

    let json: unknown;
    try {
      json = await res.json();
    } catch {
      throw new ApiError(
        res.status,
        'UNEXPECTED_ERROR',
        'Invalid JSON response from server',
        headerRequestId,
      );
    }

    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      throw new ApiError(
        res.status,
        'UNEXPECTED_ERROR',
        'Server response failed schema validation',
        headerRequestId,
      );
    }

    return parsed.data;
  }

  return {
    getHealth(): Promise<HealthResponse> {
      return request('/api/health', { method: 'GET' }, HealthResponse);
    },

    async getMe(): Promise<AuthUser | null> {
      try {
        const res = await request(
          '/api/auth/me',
          { method: 'GET', cache: 'no-store' },
          AuthResponse,
        );
        return res.user;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          return null;
        }
        throw err;
      }
    },

    login(body: LoginRequest): Promise<AuthResponse> {
      return request('/api/auth/login', { method: 'POST', body, cache: 'no-store' }, AuthResponse);
    },

    logout(): Promise<void> {
      return request('/api/auth/logout', { method: 'POST', cache: 'no-store' }, null);
    },

    getGames(): Promise<GamesResponse> {
      return request('/api/games', { method: 'GET', cache: 'default' }, GamesResponse);
    },

    getOffers(params: OfferCatalogParams = {}): Promise<CatalogResponse> {
      const qs = serializeCatalogQuery(params);
      return request(`/api/offers${qs}`, { method: 'GET' }, CatalogResponse);
    },

    getOffer(id: string): Promise<OfferDetailResponse> {
      return request(
        `/api/offers/${encodeURIComponent(id)}`,
        { method: 'GET' },
        OfferDetailResponse,
      );
    },

    reserveOffer(
      offerId: string,
      body: ReserveOfferRequest,
      idempotencyKey: string,
    ): Promise<ReserveOrderResponse> {
      return request(
        `/api/offers/${encodeURIComponent(offerId)}/reserve`,
        {
          method: 'POST',
          body,
          headers: { 'Idempotency-Key': idempotencyKey },
          cache: 'no-store',
        },
        ReserveOrderResponse,
      );
    },

    checkoutOrder(orderId: string): Promise<CheckoutResponse> {
      return request(
        `/api/orders/${encodeURIComponent(orderId)}/checkout`,
        { method: 'POST', cache: 'no-store' },
        CheckoutResponse,
      );
    },

    getOrders(): Promise<MyOrdersResponse> {
      return request('/api/orders', { method: 'GET', cache: 'no-store' }, MyOrdersResponse);
    },

    getOrder(orderId: string): Promise<OrderDetailResponse> {
      return request(
        `/api/orders/${encodeURIComponent(orderId)}`,
        { method: 'GET', cache: 'no-store' },
        OrderDetailResponse,
      );
    },

    getReceipt(receiptId: string): Promise<ReceiptDto> {
      return request(
        `/api/receipts/${encodeURIComponent(receiptId)}`,
        { method: 'GET', cache: 'no-store' },
        ReceiptDto,
      );
    },

    claimGift(token: string): Promise<ClaimGiftResponse> {
      return request(
        '/api/gifts/claim',
        { method: 'POST', body: { token }, cache: 'no-store' },
        ClaimGiftResponse,
      );
    },

    createAdminOffer(body: CreateOfferRequest): Promise<OfferSummaryDto> {
      return request(
        '/api/admin/offers',
        { method: 'POST', body, cache: 'no-store' },
        OfferSummaryDto,
      );
    },

    getAdminOfferStock(offerId: string): Promise<OfferStockResponse> {
      return request(
        `/api/admin/offers/${encodeURIComponent(offerId)}/stock`,
        { method: 'GET', cache: 'no-store' },
        OfferStockResponse,
      );
    },

    getAdminOrders(params: AdminOrdersParams = {}): Promise<AdminOrdersResponse> {
      const qs = serializeAdminOrdersQuery(params);
      return request(
        `/api/admin/orders${qs}`,
        { method: 'GET', cache: 'no-store' },
        AdminOrdersResponse,
      );
    },
  };
}

export const apiClient = createApiClient();
