import { z } from 'zod';

export const ErrorCode = {
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  NOT_FOUND: 'NOT_FOUND',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  SERVER_BUSY: 'SERVER_BUSY',
  INTERNAL: 'INTERNAL',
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

export const OfferStockResponse = z.object({
  offerId: z.string().uuid(),
  stockType: StockTypeSchema,
  total: z.number().int().nonnegative(),
  available: z.number().int().nonnegative(),
  reserved: z.number().int().nonnegative(),
  sold: z.number().int().nonnegative(),
  dropState: DropStateSchema,
  serverTime: z.string().datetime(),
});

export type OfferStockResponse = z.infer<typeof OfferStockResponse>;
