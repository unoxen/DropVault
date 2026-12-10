import {
  Category,
  CategorySchema,
  DropState,
  DropStateSchema,
  OrderStatus,
  OrderStatusSchema,
  PayStatus,
  PayStatusSchema,
  StockType,
  StockTypeSchema,
  UnitStatus,
  UnitStatusSchema,
  UserRole,
  UserRoleSchema,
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
