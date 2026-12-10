import { z } from 'zod';

export const ErrorCode = {
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  NOT_FOUND: 'NOT_FOUND',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  SERVER_BUSY: 'SERVER_BUSY',
  INTERNAL: 'INTERNAL',
  SOLD_OUT: 'SOLD_OUT',
  NOT_LIVE: 'NOT_LIVE',
  SERIAL_TAKEN: 'SERIAL_TAKEN',
  LIMIT_EXCEEDED: 'LIMIT_EXCEEDED',
  EXPIRED: 'EXPIRED',
  ALREADY_CLAIMED: 'ALREADY_CLAIMED',
  GIFT_LINK_INVALID: 'GIFT_LINK_INVALID',
  CONFLICT: 'CONFLICT',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export const ErrorBody = z.object({
  code: z.enum([
    ErrorCode.VALIDATION_FAILED,
    ErrorCode.NOT_FOUND,
    ErrorCode.UNAUTHORIZED,
    ErrorCode.FORBIDDEN,
    ErrorCode.INVALID_CREDENTIALS,
    ErrorCode.SERVER_BUSY,
    ErrorCode.INTERNAL,
    ErrorCode.SOLD_OUT,
    ErrorCode.NOT_LIVE,
    ErrorCode.SERIAL_TAKEN,
    ErrorCode.LIMIT_EXCEEDED,
    ErrorCode.EXPIRED,
    ErrorCode.ALREADY_CLAIMED,
    ErrorCode.GIFT_LINK_INVALID,
    ErrorCode.CONFLICT,
  ]),
  message: z.string(),
  requestId: z.string(),
});

export type ErrorBody = z.infer<typeof ErrorBody>;

export const HealthResponse = z.object({
  status: z.enum(['ok', 'degraded']),
  db: z.enum(['up', 'down']),
  serverTime: z.string().datetime(),
  clockOffsetMs: z.number(),
  version: z.string(),
});

export type HealthResponse = z.infer<typeof HealthResponse>;

export const UserRole = {
  PLAYER: 'player',
  ADMIN: 'admin',
} as const;

export type UserRole = (typeof UserRole)[keyof typeof UserRole];

export const UserRoleSchema = z.enum([UserRole.PLAYER, UserRole.ADMIN]);

export const Category = {
  CURRENCY_PACK: 'currency_pack',
  SKIN: 'skin',
  BUNDLE: 'bundle',
  BATTLE_PASS: 'battle_pass',
} as const;

export type Category = (typeof Category)[keyof typeof Category];

export const CategorySchema = z.enum([
  Category.CURRENCY_PACK,
  Category.SKIN,
  Category.BUNDLE,
  Category.BATTLE_PASS,
]);

export const StockType = {
  POOLED: 'pooled',
  NUMBERED: 'numbered',
} as const;

export type StockType = (typeof StockType)[keyof typeof StockType];

export const StockTypeSchema = z.enum([StockType.POOLED, StockType.NUMBERED]);

export const DropState = {
  UPCOMING: 'upcoming',
  LIVE: 'live',
  SOLD_OUT: 'sold_out',
  ENDED: 'ended',
} as const;

export type DropState = (typeof DropState)[keyof typeof DropState];

export const DropStateSchema = z.enum([
  DropState.UPCOMING,
  DropState.LIVE,
  DropState.SOLD_OUT,
  DropState.ENDED,
]);

export const UnitStatus = {
  AVAILABLE: 'available',
  RESERVED: 'reserved',
  SOLD: 'sold',
} as const;

export type UnitStatus = (typeof UnitStatus)[keyof typeof UnitStatus];

export const UnitStatusSchema = z.enum([
  UnitStatus.AVAILABLE,
  UnitStatus.RESERVED,
  UnitStatus.SOLD,
]);

export const OrderStatus = {
  RESERVED: 'reserved',
  CONFIRMED: 'confirmed',
  EXPIRED: 'expired',
  PAYMENT_FAILED: 'payment_failed',
} as const;

export type OrderStatus = (typeof OrderStatus)[keyof typeof OrderStatus];

export const OrderStatusSchema = z.enum([
  OrderStatus.RESERVED,
  OrderStatus.CONFIRMED,
  OrderStatus.EXPIRED,
  OrderStatus.PAYMENT_FAILED,
]);

export const PayStatus = {
  PENDING: 'pending',
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
  REFUND_PENDING: 'refund_pending',
  REFUNDED: 'refunded',
} as const;

export type PayStatus = (typeof PayStatus)[keyof typeof PayStatus];

export const PayStatusSchema = z.enum([
  PayStatus.PENDING,
  PayStatus.SUCCEEDED,
  PayStatus.FAILED,
  PayStatus.REFUND_PENDING,
  PayStatus.REFUNDED,
]);

// --- Auth DTOs ---

export const AuthUser = z.object({
  id: z.string().uuid(),
  username: z.string(),
  displayName: z.string(),
  role: UserRoleSchema,
});

export type AuthUser = z.infer<typeof AuthUser>;

export const LoginRequest = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(128),
});

export type LoginRequest = z.infer<typeof LoginRequest>;

export const AuthResponse = z.object({
  user: AuthUser,
});

export type AuthResponse = z.infer<typeof AuthResponse>;

// --- Games & Catalog DTOs ---

export const GameDto = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  name: z.string(),
});

export type GameDto = z.infer<typeof GameDto>;

export const GamesResponse = z.object({
  games: z.array(GameDto),
  categories: z.array(CategorySchema),
});

export type GamesResponse = z.infer<typeof GamesResponse>;

export const CatalogSort = {
  OPENS_AT_ASC: 'opens_at_asc',
  OPENS_AT_DESC: 'opens_at_desc',
  PRICE_ASC: 'price_asc',
  PRICE_DESC: 'price_desc',
} as const;

export type CatalogSort = (typeof CatalogSort)[keyof typeof CatalogSort];

export const CatalogSortSchema = z.enum([
  CatalogSort.OPENS_AT_ASC,
  CatalogSort.OPENS_AT_DESC,
  CatalogSort.PRICE_ASC,
  CatalogSort.PRICE_DESC,
]);

function parseMultiSelect<T extends z.ZodTypeAny>(itemSchema: T) {
  return z.preprocess((val) => {
    if (val === undefined || val === null || val === '') return undefined;
    const rawList = Array.isArray(val) ? val : [val];
    const items = rawList
      .flatMap((entry) => (typeof entry === 'string' ? entry.split(',') : [entry]))
      .map((entry) => (typeof entry === 'string' ? entry.trim() : entry))
      .filter((entry) => entry !== '');
    return items.length > 0 ? items : undefined;
  }, z.array(itemSchema).optional());
}

const emptyToUndefined = (val: unknown): unknown => {
  if (typeof val === 'string' && val.trim() === '') return undefined;
  return val;
};

const PG_INT4_MAX = 2_147_483_647;

export const CatalogQuery = z
  .object({
    q: z.preprocess(
      (v) => (typeof v === 'string' ? (v.trim() === '' ? undefined : v.trim()) : v),
      z.string().min(1).max(100).optional(),
    ),
    game: parseMultiSelect(z.string().min(1)),
    category: parseMultiSelect(CategorySchema),
    state: parseMultiSelect(DropStateSchema),
    minPriceCents: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().nonnegative().max(PG_INT4_MAX).optional(),
    ),
    maxPriceCents: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().nonnegative().max(PG_INT4_MAX).optional(),
    ),
    opensFrom: z.preprocess(emptyToUndefined, z.string().datetime({ offset: true }).optional()),
    opensTo: z.preprocess(emptyToUndefined, z.string().datetime({ offset: true }).optional()),
    sort: z.preprocess(emptyToUndefined, CatalogSortSchema.default(CatalogSort.OPENS_AT_ASC)),
    page: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(100_000).default(1)),
    pageSize: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(100).default(24)),
  })
  .superRefine((val, ctx) => {
    if (
      val.minPriceCents !== undefined &&
      val.maxPriceCents !== undefined &&
      val.minPriceCents > val.maxPriceCents
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['maxPriceCents'],
        message: 'maxPriceCents must be >= minPriceCents',
      });
    }
    if (
      val.opensFrom !== undefined &&
      val.opensTo !== undefined &&
      Date.parse(val.opensFrom) > Date.parse(val.opensTo)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['opensTo'],
        message: 'opensTo must be >= opensFrom',
      });
    }
  });

export type CatalogQuery = z.infer<typeof CatalogQuery>;

export const OfferSummaryDto = z.object({
  id: z.string().uuid(),
  gameId: z.string().uuid(),
  gameSlug: z.string(),
  gameName: z.string(),
  title: z.string(),
  description: z.string(),
  category: CategorySchema,
  priceCents: z.number().int().positive(),
  stockType: StockTypeSchema,
  totalStock: z.number().int().positive(),
  availableCount: z.number().int().nonnegative(),
  reservedCount: z.number().int().nonnegative(),
  soldCount: z.number().int().nonnegative(),
  perPlayerLimit: z.number().int().min(1),
  opensAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  dropState: DropStateSchema,
});

export type OfferSummaryDto = z.infer<typeof OfferSummaryDto>;

export const CatalogResponse = z.object({
  items: z.array(OfferSummaryDto),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  serverTime: z.string().datetime(),
});

export type CatalogResponse = z.infer<typeof CatalogResponse>;

export const UnitGridState = {
  AVAILABLE: 'available',
  RESERVED_BY_OTHERS: 'reserved_by_others',
  RESERVED_BY_ME: 'reserved_by_me',
  SOLD: 'sold',
} as const;

export type UnitGridState = (typeof UnitGridState)[keyof typeof UnitGridState];

export const UnitGridStateSchema = z.enum([
  UnitGridState.AVAILABLE,
  UnitGridState.RESERVED_BY_OTHERS,
  UnitGridState.RESERVED_BY_ME,
  UnitGridState.SOLD,
]);

export const OfferUnitDto = z.object({
  serial: z.number().int().positive(),
  state: UnitGridStateSchema,
});

export type OfferUnitDto = z.infer<typeof OfferUnitDto>;

export const PlayerOfferUsageDto = z.object({
  held: z.number().int().nonnegative(),
  purchased: z.number().int().nonnegative(),
  remainingLimit: z.number().int().nonnegative(),
});

export type PlayerOfferUsageDto = z.infer<typeof PlayerOfferUsageDto>;

export const OfferDetailResponse = z.object({
  offer: OfferSummaryDto,
  units: z.array(OfferUnitDto),
  myUsage: PlayerOfferUsageDto.nullable(),
  serverTime: z.string().datetime(),
});

export type OfferDetailResponse = z.infer<typeof OfferDetailResponse>;

// --- Admin Offer DTOs ---

export const CreateOfferRequest = z
  .object({
    gameId: z.string().uuid(),
    title: z.string().trim().min(1).max(160),
    description: z.string().trim().max(2000).default(''),
    category: CategorySchema,
    priceCents: z.number().int().positive().max(10_000_000),
    stockType: StockTypeSchema,
    totalStock: z.number().int().positive(),
    perPlayerLimit: z.number().int().positive().max(100_000),
    opensAt: z.string().datetime({ offset: true }),
    endsAt: z.string().datetime({ offset: true }),
  })
  .superRefine((val, ctx) => {
    if (Date.parse(val.endsAt) <= Date.parse(val.opensAt)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endsAt'],
        message: 'endsAt must be after opensAt',
      });
    }
    const maxStock = val.stockType === StockType.NUMBERED ? 10_000 : 100_000;
    if (val.totalStock > maxStock) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['totalStock'],
        message: `totalStock for ${val.stockType} offers cannot exceed ${maxStock}`,
      });
    }
    if (val.priceCents * Math.min(val.perPlayerLimit, val.totalStock) > PG_INT4_MAX) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['priceCents'],
        message: 'Maximum order amount exceeds int4 limit',
      });
    }
  });

export type CreateOfferRequest = z.infer<typeof CreateOfferRequest>;

export const OfferReconcileDto = z.object({
  ok: z.boolean(),
  diffs: z.array(z.string()),
});

export type OfferReconcileDto = z.infer<typeof OfferReconcileDto>;

export const OfferStockResponse = z.object({
  offerId: z.string().uuid(),
  stockType: StockTypeSchema,
  total: z.number().int().nonnegative(),
  available: z.number().int().nonnegative(),
  reserved: z.number().int().nonnegative(),
  sold: z.number().int().nonnegative(),
  dropState: DropStateSchema,
  reconcile: OfferReconcileDto,
  serverTime: z.string().datetime(),
});

export type OfferStockResponse = z.infer<typeof OfferStockResponse>;

// --- Webhook & Gift Enums ---

export const WebhookEventType = {
  PAYMENT_SUCCEEDED: 'payment.succeeded',
  PAYMENT_FAILED: 'payment.failed',
} as const;

export type WebhookEventType = (typeof WebhookEventType)[keyof typeof WebhookEventType];

export const WebhookEventTypeSchema = z.enum([
  WebhookEventType.PAYMENT_SUCCEEDED,
  WebhookEventType.PAYMENT_FAILED,
]);

export const WebhookEventResult = {
  APPLIED: 'applied',
  DUPLICATE: 'duplicate',
  IGNORED_STALE: 'ignored_stale',
  LATE_REFUND: 'late_refund',
  UNKNOWN_PAYMENT: 'unknown_payment',
} as const;

export type WebhookEventResult = (typeof WebhookEventResult)[keyof typeof WebhookEventResult];

export const WebhookEventResultSchema = z.enum([
  WebhookEventResult.APPLIED,
  WebhookEventResult.DUPLICATE,
  WebhookEventResult.IGNORED_STALE,
  WebhookEventResult.LATE_REFUND,
  WebhookEventResult.UNKNOWN_PAYMENT,
]);

export const GiftClaimStatus = {
  SENT: 'sent',
  OPENED: 'opened',
  LINK_EXPIRED: 'link_expired',
} as const;

export type GiftClaimStatus = (typeof GiftClaimStatus)[keyof typeof GiftClaimStatus];

export const GiftClaimStatusSchema = z.enum([
  GiftClaimStatus.SENT,
  GiftClaimStatus.OPENED,
  GiftClaimStatus.LINK_EXPIRED,
]);

export const OrderViewerRole = {
  SELF: 'self',
  BUYER: 'buyer',
  RECIPIENT: 'recipient',
} as const;

export type OrderViewerRole = (typeof OrderViewerRole)[keyof typeof OrderViewerRole];

export const OrderViewerRoleSchema = z.enum([
  OrderViewerRole.SELF,
  OrderViewerRole.BUYER,
  OrderViewerRole.RECIPIENT,
]);

// --- Reserve & Checkout DTOs ---

export const ReserveOfferRequest = z
  .object({
    quantity: z.number().int().positive().max(100).optional(),
    serials: z.array(z.number().int().positive().max(10_000)).min(1).max(100).optional(),
    recipientUsername: z.string().trim().min(1).max(64).optional(),
    recipientId: z.string().uuid().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.quantity === undefined && val.serials === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['quantity'],
        message: 'Either quantity or serials is required',
      });
    }
    if (
      val.quantity !== undefined &&
      val.serials !== undefined &&
      val.serials.length !== val.quantity
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['quantity'],
        message: 'quantity must match serials length when both are provided',
      });
    }
    if (val.serials !== undefined && new Set(val.serials).size !== val.serials.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['serials'],
        message: 'serials must not contain duplicates',
      });
    }
    if (val.recipientId !== undefined && val.recipientUsername !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['recipientUsername'],
        message: 'Provide either recipientId or recipientUsername, not both',
      });
    }
  });

export type ReserveOfferRequest = z.infer<typeof ReserveOfferRequest>;

export const ReserveOrderResponse = z.object({
  orderId: z.string().uuid(),
  offerId: z.string().uuid(),
  buyerId: z.string().uuid(),
  recipientId: z.string().uuid(),
  isGift: z.boolean(),
  quantity: z.number().int().positive(),
  serials: z.array(z.number().int().positive()).nullable(),
  amountCents: z.number().int().positive(),
  status: OrderStatusSchema,
  createdAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  serverTime: z.string().datetime(),
});

export type ReserveOrderResponse = z.infer<typeof ReserveOrderResponse>;

export const CheckoutResponse = z.object({
  paymentId: z.string().uuid(),
  orderId: z.string().uuid(),
  amountCents: z.number().int().positive(),
  status: PayStatusSchema,
  payUrl: z.string().url(),
  expiresAt: z.string().datetime(),
  serverTime: z.string().datetime(),
});

export type CheckoutResponse = z.infer<typeof CheckoutResponse>;

// --- Orders, Receipts & Gift Claim DTOs ---

export const CounterpartyDto = z.object({
  username: z.string(),
  displayName: z.string(),
});

export type CounterpartyDto = z.infer<typeof CounterpartyDto>;

export const MyOrderDto = z.object({
  id: z.string().uuid(),
  offerId: z.string().uuid(),
  offerTitle: z.string(),
  gameSlug: z.string(),
  gameName: z.string(),
  stockType: StockTypeSchema,
  quantity: z.number().int().positive(),
  serials: z.array(z.number().int().positive()).nullable(),
  amountCents: z.number().int().positive(),
  status: OrderStatusSchema,
  paymentStatus: PayStatusSchema.nullable(),
  refundedLate: z.boolean(),
  isGift: z.boolean(),
  viewerRole: OrderViewerRoleSchema,
  counterparty: CounterpartyDto.nullable(),
  receiptId: z.string().nullable(),
  giftClaimStatus: GiftClaimStatusSchema.nullable(),
  giftClaimedAt: z.string().datetime().nullable(),
  giftClaimExpiresAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  confirmedAt: z.string().datetime().nullable(),
});

export type MyOrderDto = z.infer<typeof MyOrderDto>;

export const MyOrdersResponse = z.object({
  items: z.array(MyOrderDto),
  serverTime: z.string().datetime(),
});

export type MyOrdersResponse = z.infer<typeof MyOrdersResponse>;

export const OrderDetailResponse = z.object({
  order: MyOrderDto,
  serverTime: z.string().datetime(),
});

export type OrderDetailResponse = z.infer<typeof OrderDetailResponse>;

export const ReceiptDto = z.object({
  receiptId: z.string(),
  qrPayload: z.string(),
  orderId: z.string().uuid(),
  offerId: z.string().uuid(),
  offerTitle: z.string(),
  gameName: z.string(),
  stockType: StockTypeSchema,
  quantity: z.number().int().positive(),
  serials: z.array(z.number().int().positive()).nullable(),
  amountCents: z.number().int().positive(),
  confirmedAt: z.string().datetime(),
  recipient: z.object({
    id: z.string().uuid(),
    username: z.string(),
    displayName: z.string(),
  }),
  isGift: z.boolean(),
  giftedBy: CounterpartyDto.nullable(),
});

export type ReceiptDto = z.infer<typeof ReceiptDto>;

export const ClaimGiftRequest = z.object({
  token: z.string().trim().min(1).max(256),
});

export type ClaimGiftRequest = z.infer<typeof ClaimGiftRequest>;

export const ClaimGiftResponse = z.object({
  orderId: z.string().uuid(),
  receiptId: z.string(),
  claimedAt: z.string().datetime(),
  receipt: ReceiptDto,
});

export type ClaimGiftResponse = z.infer<typeof ClaimGiftResponse>;

// --- Webhook & Refund DTOs ---

export const PaymentWebhookPayload = z.object({
  eventId: z.string().min(1).max(128),
  type: WebhookEventTypeSchema,
  paymentId: z.string().uuid(),
  amountCents: z.number().int().positive().max(PG_INT4_MAX),
});

export type PaymentWebhookPayload = z.infer<typeof PaymentWebhookPayload>;

export const WebhookAckResponse = z.object({
  received: z.literal(true),
  result: WebhookEventResultSchema,
});

export type WebhookAckResponse = z.infer<typeof WebhookAckResponse>;

export const ProviderRefundRequest = z.object({
  paymentId: z.string().uuid(),
  amountCents: z.number().int().positive(),
});

export type ProviderRefundRequest = z.infer<typeof ProviderRefundRequest>;

export const ProviderRefundResponse = z.object({
  refundRef: z.string().min(1),
  status: z.literal('refunded'),
});

export type ProviderRefundResponse = z.infer<typeof ProviderRefundResponse>;

export const SimulateWebhookStep = z.object({
  type: WebhookEventTypeSchema,
  eventId: z.string().trim().min(1).max(128).optional(),
  delayMs: z.number().int().min(0).max(30_000).default(0),
  tamperSignature: z.boolean().default(false),
  parallelGroup: z.string().trim().min(1).max(64).optional(),
});

export type SimulateWebhookStep = z.infer<typeof SimulateWebhookStep>;

export const SimulatePaymentRequest = z.object({
  paymentId: z.string().uuid(),
  amountCents: z.number().int().positive().max(PG_INT4_MAX),
  mode: z.enum(['sync', 'async']).default('sync'),
  script: z.array(SimulateWebhookStep).min(1).max(20),
});

export type SimulatePaymentRequest = z.infer<typeof SimulatePaymentRequest>;

export const MockDeliveryRecordDto = z.object({
  id: z.string().uuid(),
  paymentId: z.string().uuid(),
  eventId: z.string(),
  type: WebhookEventTypeSchema,
  tampered: z.boolean(),
  requestId: z.string(),
  sentAt: z.string().datetime(),
  durationMs: z.number().int().nonnegative(),
  httpStatus: z.number().int().nullable(),
  apiResult: z.string().nullable(),
  error: z.string().nullable(),
});

export type MockDeliveryRecordDto = z.infer<typeof MockDeliveryRecordDto>;

export const SimulatePaymentSyncResponse = z.object({
  paymentId: z.string().uuid(),
  mode: z.literal('sync'),
  deliveries: z.array(MockDeliveryRecordDto),
});

export type SimulatePaymentSyncResponse = z.infer<typeof SimulatePaymentSyncResponse>;

export const SimulatePaymentAsyncResponse = z.object({
  paymentId: z.string().uuid(),
  mode: z.literal('async'),
  scheduledCount: z.number().int().positive(),
});

export type SimulatePaymentAsyncResponse = z.infer<typeof SimulatePaymentAsyncResponse>;

export const MockDeliveriesResponse = z.object({
  paymentId: z.string().uuid(),
  deliveries: z.array(MockDeliveryRecordDto),
});

export type MockDeliveriesResponse = z.infer<typeof MockDeliveriesResponse>;

// --- Reconciliation, Admin Orders & Test Control DTOs ---

export const OfferInvariantsResponse = z.object({
  ok: z.boolean(),
  offerId: z.string().uuid(),
  stockType: StockTypeSchema,
  counters: z.object({
    total: z.number().int(),
    available: z.number().int(),
    reserved: z.number().int(),
    sold: z.number().int(),
  }),
  recomputed: z.object({
    ordersReserved: z.number().int(),
    ordersConfirmed: z.number().int(),
    usageHeld: z.number().int(),
    usagePurchased: z.number().int(),
    limitViolations: z.number().int(),
    unitsTotal: z.number().int().nullable(),
    unitsAvailable: z.number().int().nullable(),
    unitsReserved: z.number().int().nullable(),
    unitsSold: z.number().int().nullable(),
    mismatchedUnitOrders: z.number().int().nullable(),
  }),
  diffs: z.array(z.string()),
});

export type OfferInvariantsResponse = z.infer<typeof OfferInvariantsResponse>;

export const AdminOrdersQuery = z.object({
  offerId: z.preprocess(emptyToUndefined, z.string().uuid().optional()),
  status: z.preprocess(emptyToUndefined, OrderStatusSchema.optional()),
  paymentStatus: z.preprocess(emptyToUndefined, PayStatusSchema.optional()),
  page: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(100_000).default(1)),
  pageSize: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(100).default(25)),
});

export type AdminOrdersQuery = z.infer<typeof AdminOrdersQuery>;

export const AdminWebhookEventDto = z.object({
  id: z.string(),
  providerEventId: z.string(),
  eventType: z.string(),
  receivedAt: z.string().datetime(),
  result: WebhookEventResultSchema,
});

export type AdminWebhookEventDto = z.infer<typeof AdminWebhookEventDto>;

export const AdminOrderDto = z.object({
  id: z.string().uuid(),
  offerId: z.string().uuid(),
  offerTitle: z.string(),
  buyer: z.object({
    id: z.string().uuid(),
    username: z.string(),
    displayName: z.string(),
  }),
  recipient: z.object({
    id: z.string().uuid(),
    username: z.string(),
    displayName: z.string(),
  }),
  isGift: z.boolean(),
  quantity: z.number().int().positive(),
  serials: z.array(z.number().int().positive()).nullable(),
  amountCents: z.number().int().positive(),
  status: OrderStatusSchema,
  createdAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  confirmedAt: z.string().datetime().nullable(),
  receiptId: z.string().nullable(),
  refundedLate: z.boolean(),
  payment: z
    .object({
      id: z.string().uuid(),
      status: PayStatusSchema,
      amountCents: z.number().int().positive(),
      refundRef: z.string().nullable(),
      createdAt: z.string().datetime(),
      updatedAt: z.string().datetime(),
    })
    .nullable(),
  webhookEvents: z.array(AdminWebhookEventDto),
});

export type AdminOrderDto = z.infer<typeof AdminOrderDto>;

export const AdminOrdersResponse = z.object({
  items: z.array(AdminOrderDto),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  serverTime: z.string().datetime(),
});

export type AdminOrdersResponse = z.infer<typeof AdminOrdersResponse>;

export const TestClockResponse = z.object({
  serverTime: z.string().datetime(),
  nowMs: z.number().int(),
  offsetMs: z.number().int().nonnegative(),
});

export type TestClockResponse = z.infer<typeof TestClockResponse>;

export const TestClockAdvanceRequest = z.object({
  ms: z
    .number()
    .int()
    .positive()
    .max(365 * 24 * 3_600_000),
});

export type TestClockAdvanceRequest = z.infer<typeof TestClockAdvanceRequest>;

export const TestClockAdvanceResponse = TestClockResponse.extend({
  expiredCount: z.number().int().nonnegative(),
});

export type TestClockAdvanceResponse = z.infer<typeof TestClockAdvanceResponse>;

export const TestCreatePlayersRequest = z.object({
  count: z.number().int().min(1).max(1000),
  prefix: z.string().trim().min(1).max(32).optional(),
});

export type TestCreatePlayersRequest = z.infer<typeof TestCreatePlayersRequest>;

export const TestCreatedPlayerDto = z.object({
  id: z.string().uuid(),
  username: z.string(),
  displayName: z.string(),
  cookie: z.string(),
});

export type TestCreatedPlayerDto = z.infer<typeof TestCreatedPlayerDto>;

export const TestCreatePlayersResponse = z.object({
  players: z.array(TestCreatedPlayerDto),
});

export type TestCreatePlayersResponse = z.infer<typeof TestCreatePlayersResponse>;

// --- Canonical Signing Payload Builders (browser-safe) ---

export function buildCheckoutPayUrlCanonical(params: {
  paymentId: string;
  orderId: string;
  amountCents: number;
  expiresAt: string;
  returnUrl: string;
}): string {
  return `${params.paymentId}|${params.orderId}|${params.amountCents}|${params.expiresAt}|${params.returnUrl}`;
}

export function buildWebhookSignaturePayload(timestampSec: number, rawBody: string): string {
  return `${timestampSec}.${rawBody}`;
}
