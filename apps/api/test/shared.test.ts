import { randomUUID } from 'node:crypto';
import {
  AdminOrdersQuery,
  CatalogQuery,
  Category,
  CategorySchema,
  ClaimGiftRequest,
  CreateOfferRequest,
  DropState,
  DropStateSchema,
  GiftClaimStatus,
  GiftClaimStatusSchema,
  OrderStatus,
  OrderStatusSchema,
  OrderViewerRole,
  OrderViewerRoleSchema,
  PayStatus,
  PayStatusSchema,
  PaymentWebhookPayload,
  ReserveOfferRequest,
  StockType,
  StockTypeSchema,
  TestClockAdvanceRequest,
  TestCreatePlayersRequest,
  UnitStatus,
  UnitStatusSchema,
  UserRole,
  UserRoleSchema,
  WebhookEventResult,
  WebhookEventResultSchema,
  WebhookEventType,
  WebhookEventTypeSchema,
  buildCheckoutPayUrlCanonical,
  buildWebhookSignaturePayload,
} from '@dropvault/shared';
import { describe, expect, it } from 'vitest';

const enumPairs = [
  ['UserRole', UserRole, UserRoleSchema],
  ['Category', Category, CategorySchema],
  ['StockType', StockType, StockTypeSchema],
  ['DropState', DropState, DropStateSchema],
  ['UnitStatus', UnitStatus, UnitStatusSchema],
  ['OrderStatus', OrderStatus, OrderStatusSchema],
  ['PayStatus', PayStatus, PayStatusSchema],
  ['WebhookEventType', WebhookEventType, WebhookEventTypeSchema],
  ['WebhookEventResult', WebhookEventResult, WebhookEventResultSchema],
  ['GiftClaimStatus', GiftClaimStatus, GiftClaimStatusSchema],
  ['OrderViewerRole', OrderViewerRole, OrderViewerRoleSchema],
] as const;

describe('@dropvault/shared domain enum schemas', () => {
  it.each(enumPairs)(
    '%s schema accepts all exported values and rejects invalid values',
    (_name, obj, schema) => {
      const values = Object.values(obj);
      expect(values.length).toBeGreaterThan(0);

      for (const val of values) {
        expect(schema.safeParse(val).success).toBe(true);
      }

      expect(schema.options).toEqual(values);
      expect(schema.safeParse('').success).toBe(false);
      expect(schema.safeParse('__invalid_enum_value__').success).toBe(false);
      expect(schema.safeParse(123).success).toBe(false);
    },
  );
});

describe('@dropvault/shared DTO integer bounds', () => {
  it('bounds CatalogQuery minPriceCents, maxPriceCents, and page within safe Postgres ranges', () => {
    expect(
      CatalogQuery.safeParse({
        minPriceCents: '2147483647',
        maxPriceCents: '2147483647',
        page: '100000',
      }).success,
    ).toBe(true);

    expect(CatalogQuery.safeParse({ minPriceCents: '2147483648' }).success).toBe(false);
    expect(CatalogQuery.safeParse({ maxPriceCents: '2147483648' }).success).toBe(false);
    expect(CatalogQuery.safeParse({ minPriceCents: '1.5' }).success).toBe(false);
    expect(CatalogQuery.safeParse({ minPriceCents: 'Infinity' }).success).toBe(false);
    expect(CatalogQuery.safeParse({ page: '1.5' }).success).toBe(false);
    expect(CatalogQuery.safeParse({ page: '100001' }).success).toBe(false);
    expect(CatalogQuery.safeParse({ page: '10000000000000000' }).success).toBe(false);
  });

  it('bounds CreateOfferRequest priceCents, perPlayerLimit, and max order amount <= int4 max', () => {
    const base = {
      gameId: randomUUID(),
      title: 'Bounded Offer',
      category: Category.SKIN,
      priceCents: 1000,
      stockType: StockType.POOLED,
      totalStock: 1000,
      perPlayerLimit: 10,
      opensAt: '2026-07-01T10:00:00.000Z',
      endsAt: '2026-07-01T12:00:00.000Z',
    };

    expect(
      CreateOfferRequest.safeParse({
        ...base,
        priceCents: 10_000_000,
        perPlayerLimit: 214,
        totalStock: 1000,
      }).success,
    ).toBe(true);

    // priceCents cap (> 10_000_000)
    expect(CreateOfferRequest.safeParse({ ...base, priceCents: 10_000_001 }).success).toBe(false);
    // perPlayerLimit cap (> 100_000)
    expect(CreateOfferRequest.safeParse({ ...base, perPlayerLimit: 100_001 }).success).toBe(false);
    // priceCents * min(perPlayerLimit, totalStock) > 2_147_483_647
    expect(
      CreateOfferRequest.safeParse({
        ...base,
        priceCents: 10_000_000,
        perPlayerLimit: 215,
        totalStock: 1000,
      }).success,
    ).toBe(false);
    // When totalStock caps effective max quantity <= 214, product is within int4 max
    expect(
      CreateOfferRequest.safeParse({
        ...base,
        priceCents: 10_000_000,
        perPlayerLimit: 500,
        totalStock: 214,
      }).success,
    ).toBe(true);
    // Exact boundary at max perPlayerLimit/totalStock (100_000): 21_474 * 100_000 <= int4 max < 21_475 * 100_000
    expect(
      CreateOfferRequest.safeParse({
        ...base,
        priceCents: 21_474,
        perPlayerLimit: 100_000,
        totalStock: 100_000,
      }).success,
    ).toBe(true);
    expect(
      CreateOfferRequest.safeParse({
        ...base,
        priceCents: 21_475,
        perPlayerLimit: 100_000,
        totalStock: 100_000,
      }).success,
    ).toBe(false);
  });

  it('validates Step 4 ReserveOfferRequest, AdminOrdersQuery, TestControl DTOs, and signing helpers', () => {
    expect(ReserveOfferRequest.safeParse({}).success).toBe(false);
    expect(ReserveOfferRequest.safeParse({ quantity: 2, serials: [1] }).success).toBe(false);
    expect(ReserveOfferRequest.safeParse({ serials: [2, 2] }).success).toBe(false);
    expect(
      ReserveOfferRequest.safeParse({
        quantity: 1,
        recipientId: randomUUID(),
        recipientUsername: 'player2',
      }).success,
    ).toBe(false);
    expect(
      ReserveOfferRequest.safeParse({ quantity: 2, recipientUsername: 'player2' }).success,
    ).toBe(true);
    expect(ReserveOfferRequest.safeParse({ serials: [3, 1], quantity: 2 }).success).toBe(true);

    expect(ClaimGiftRequest.safeParse({ token: '   ' }).success).toBe(false);
    expect(ClaimGiftRequest.safeParse({ token: 'abc' }).success).toBe(true);

    expect(
      PaymentWebhookPayload.safeParse({
        eventId: 'evt_1',
        type: WebhookEventType.PAYMENT_SUCCEEDED,
        paymentId: randomUUID(),
        amountCents: 2_147_483_648,
      }).success,
    ).toBe(false);

    const parsedAdminQuery = AdminOrdersQuery.parse({
      offerId: '',
      status: '',
      paymentStatus: '',
    });
    expect(parsedAdminQuery).toEqual({ page: 1, pageSize: 25 });

    expect(TestClockAdvanceRequest.safeParse({ ms: 0 }).success).toBe(false);
    expect(TestClockAdvanceRequest.safeParse({ ms: 1000 }).success).toBe(true);
    expect(TestCreatePlayersRequest.safeParse({ count: 0 }).success).toBe(false);
    expect(TestCreatePlayersRequest.safeParse({ count: 1001 }).success).toBe(false);
    expect(TestCreatePlayersRequest.safeParse({ count: 10, prefix: 'p' }).success).toBe(true);

    expect(
      buildCheckoutPayUrlCanonical({
        paymentId: 'p1',
        orderId: 'o1',
        amountCents: 1999,
        expiresAt: '2026-01-01T00:00:00.000Z',
        returnUrl: 'http://localhost:5173/orders/o1',
      }),
    ).toBe('p1|o1|1999|2026-01-01T00:00:00.000Z|http://localhost:5173/orders/o1');
    expect(buildWebhookSignaturePayload(1700000000, '{"a":1}')).toBe('1700000000.{"a":1}');
  });
});
