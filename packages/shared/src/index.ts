import { z } from 'zod';

export const ErrorCode = {
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  NOT_FOUND: 'NOT_FOUND',
  SERVER_BUSY: 'SERVER_BUSY',
  INTERNAL: 'INTERNAL',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export const ErrorBody = z.object({
  code: z.enum([
    ErrorCode.VALIDATION_FAILED,
    ErrorCode.NOT_FOUND,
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
