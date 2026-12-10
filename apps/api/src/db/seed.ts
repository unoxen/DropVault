import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type pg from 'pg';
import {
  Category,
  OrderStatus,
  PayStatus,
  StockType,
  UnitStatus,
  UserRole,
} from '@dropvault/shared';
import { hashPassword } from '../auth/password.js';
import type { Clock } from '../clock.js';
import { withTransaction } from './pool.js';

const SEED_LOCK_KEY = '4815162343';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export interface SeedLogger {
  info(obj: Record<string, unknown>, msg: string): void;
}

export interface SeedOptions {
  reset?: boolean;
  logger?: SeedLogger;
}

export interface SeedResult {
  seeded: boolean;
  games: number;
  offers: number;
  units: number;
  users: number;
  orders: number;
}

export interface SeedAccountMeta {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
}

interface SeedAccountSpec extends SeedAccountMeta {
  password: string;
}

interface SeedGameSpec {
  id: string;
  slug: string;
  name: string;
}

type OfferStateKind = 'upcoming' | 'live' | 'sold_out' | 'ended';

interface OfferRow {
  id: string;
  gameId: string;
  title: string;
  description: string;
  category: Category;
  priceCents: number;
  stockType: StockType;
  totalStock: number;
  availableCount: number;
  reservedCount: number;
  soldCount: number;
  perPlayerLimit: number;
  opensAt: Date;
  endsAt: Date;
  createdAt: Date;
}

interface UnitRow {
  offerId: string;
  serial: number;
  status: UnitStatus;
  orderId: string | null;
}

interface OrderRow {
  id: string;
  offerId: string;
  buyerId: string;
  recipientId: string;
  quantity: number;
  serials: number[] | null;
  amountCents: number;
  status: OrderStatus;
  expiresAt: Date;
  createdAt: Date;
  confirmedAt: Date;
  idempotencyKey: string;
  receiptId: string;
}

interface PaymentRow {
  id: string;
  orderId: string;
  amountCents: number;
  status: PayStatus;
  createdAt: Date;
  updatedAt: Date;
}

interface WebhookEventRow {
  paymentId: string;
  providerEventId: string;
  eventType: string;
  payload: string;
  receivedAt: Date;
  result: string;
}

interface UsageRow {
  offerId: string;
  playerId: string;
  held: number;
  purchased: number;
}

interface GiftClaimRow {
  tokenHash: Buffer;
  orderId: string;
  expiresAt: Date;
  claimedAt: Date;
}

function deterministicUuid(namespace: string, key: string | number): string {
  const hash = createHash('sha256')
    .update(`${namespace}:${String(key)}`)
    .digest();
  hash[6] = (hash[6]! & 0x0f) | 0x40;
  hash[8] = (hash[8]! & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function deterministicReceiptId(key: string): string {
  const bytes = createHash('sha256').update(`receipt:${key}`).digest().subarray(0, 16);
  return `rcpt_${bytes.toString('base64url')}`;
}

function deterministicTokenHash(key: string): Buffer {
  const rawToken = createHash('sha256').update(`gift-token:${key}`).digest();
  return createHash('sha256').update(rawToken).digest();
}

function addMs(base: Date, deltaMs: number): Date {
  return new Date(base.getTime() + deltaMs);
}

const ACCOUNT_SPECS: readonly SeedAccountSpec[] = [
  {
    id: deterministicUuid('user', 'admin'),
    username: 'admin',
    displayName: 'Vault Operator',
    role: UserRole.ADMIN,
    password: 'admin1234',
  },
  {
    id: deterministicUuid('user', 'player1'),
    username: 'player1',
    displayName: 'Aria Vance',
    role: UserRole.PLAYER,
    password: 'player1234',
  },
  {
    id: deterministicUuid('user', 'player2'),
    username: 'player2',
    displayName: 'Kai Mercer',
    role: UserRole.PLAYER,
    password: 'player1234',
  },
  {
    id: deterministicUuid('user', 'player3'),
    username: 'player3',
    displayName: 'Nova Lin',
    role: UserRole.PLAYER,
    password: 'player1234',
  },
  {
    id: deterministicUuid('user', 'player4'),
    username: 'player4',
    displayName: 'Rook Sterling',
    role: UserRole.PLAYER,
    password: 'player1234',
  },
  {
    id: deterministicUuid('user', 'player5'),
    username: 'player5',
    displayName: 'Zara Kestrel',
    role: UserRole.PLAYER,
    password: 'player1234',
  },
];

export const SEED_ACCOUNTS: readonly SeedAccountMeta[] = ACCOUNT_SPECS.map(
  ({ id, username, displayName, role }) => ({
    id,
    username,
    displayName,
    role,
  }),
);

export const SEED_GAMES: readonly SeedGameSpec[] = [
  { id: deterministicUuid('game', 'aether-rift'), slug: 'aether-rift', name: 'Aether Rift' },
  { id: deterministicUuid('game', 'iron-horizon'), slug: 'iron-horizon', name: 'Iron Horizon' },
  { id: deterministicUuid('game', 'neon-drifters'), slug: 'neon-drifters', name: 'Neon Drifters' },
];

const CATEGORIES: readonly Category[] = [
  Category.CURRENCY_PACK,
  Category.SKIN,
  Category.BUNDLE,
  Category.BATTLE_PASS,
];

const PRICE_LADDER = [199, 499, 999, 1499, 1999, 2499, 2999, 3999, 4999, 6999, 7999, 9999] as const;
const POOLED_STOCK_SIZES = [25, 50, 100, 250, 500, 1000, 2500, 5000] as const;
const NUMBERED_STOCK_SIZES = [10, 20, 25, 40, 50, 60, 75, 100, 150, 200] as const;

interface GameVocabulary {
  prefixes: readonly string[];
  nouns: Record<Category, readonly string[]>;
  editions: readonly string[];
}

const VOCABULARY_BY_SLUG: Record<string, GameVocabulary> = {
  'aether-rift': {
    prefixes: [
      'Astral',
      'Celestial',
      'Void',
      'Starlight',
      'Riftborn',
      'Radiant',
      'Chrono',
      'Eclipsed',
    ],
    nouns: {
      [Category.CURRENCY_PACK]: ['Shard Cache', 'Aether Reserve', 'Prism Stash', 'Mana Vault'],
      [Category.SKIN]: ['Blade Aspect', 'Valkyrie Vestment', 'Riftwalker Cloak', 'Halo Crest'],
      [Category.BUNDLE]: ['Conclave Arsenal', 'Archmage Reliquary', 'Sanctum Kit', 'Oathbound Set'],
      [Category.BATTLE_PASS]: [
        'Rift Season Pass',
        'Ascension Track',
        'Starfall Charter',
        'Realm Ledger',
      ],
    },
    editions: ['Standard', 'Mythic', 'Awakened', 'Signature'],
  },
  'iron-horizon': {
    prefixes: ['Titan', 'Bastion', 'Vanguard', 'Siege', 'Obsidian', 'Apex', 'Steel', 'Foundry'],
    nouns: {
      [Category.CURRENCY_PACK]: [
        'Core Reserve',
        'Alloy Bullion',
        'Reactor Credits',
        'Command Cache',
      ],
      [Category.SKIN]: ['Mech Chassis', 'Orbital Plating', 'Bulwark Armor', 'Railgun Frame'],
      [Category.BUNDLE]: ['Strike Squadron', 'Armory Crate', 'Drop Pod Pack', 'Garrison Kit'],
      [Category.BATTLE_PASS]: [
        'Frontline Pass',
        'Campaign Order',
        'Operation Mandate',
        'Sector Charter',
      ],
    },
    editions: ['Mk.II', 'Tactical', 'Heavy', 'Command'],
  },
  'neon-drifters': {
    prefixes: ['Pulse', 'Chrome', 'Hyper', 'Mirage', 'Midnight', 'Volt', 'Synth', 'Turbo'],
    nouns: {
      [Category.CURRENCY_PACK]: ['Nitro Chips', 'Grid Credits', 'Holo Tokens', 'Circuit Stash'],
      [Category.SKIN]: ['Interceptor Wrap', 'Laser Visor', 'Slipstream Suit', 'Afterburner Trim'],
      [Category.BUNDLE]: ['Nightrun Garage', 'Street Crew Pack', 'Apex Tune Kit', 'Underglow Box'],
      [Category.BATTLE_PASS]: [
        'Circuit Pass',
        'Drift License',
        'Metro Tour Pass',
        'Grid Season Key',
      ],
    },
    editions: ['Turbo', 'Overdrive', 'Prismatic', 'Street'],
  },
};

function buildOfferTitleAndDescription(
  game: SeedGameSpec,
  category: Category,
  stockType: StockType,
  perGameIdx: number,
): { title: string; description: string } {
  const vocab = VOCABULARY_BY_SLUG[game.slug]!;
  const prefix = vocab.prefixes[perGameIdx % vocab.prefixes.length]!;
  const nounPool = vocab.nouns[category];
  const noun = nounPool[Math.floor(perGameIdx / 4) % nounPool.length]!;
  const edition = vocab.editions[Math.floor(perGameIdx / 8) % vocab.editions.length]!;
  const variant = Math.floor(perGameIdx / 32) + 1;
  const suffix = variant > 1 ? ` Vol.${variant}` : '';
  const title = `${prefix} ${noun} — ${edition}${suffix}`;

  const stockLabel =
    stockType === StockType.NUMBERED
      ? 'Serialized collector release with numbered ownership.'
      : 'Limited vault allocation available while supplies last.';
  const description = `${game.name} ${category.replace('_', ' ')} drop. ${stockLabel}`;
  return { title, description };
}

function buildStateDistribution(gameIdx: number): readonly OfferStateKind[] {
  // 50 per game: 8 upcoming (24 total), 30/30/31 live (91 total), 5 sold_out (15 total), 7/7/6 ended (20 total)
  const counts: Record<OfferStateKind, number> = {
    upcoming: 8,
    live: gameIdx === 2 ? 31 : 30,
    sold_out: 5,
    ended: gameIdx === 2 ? 6 : 7,
  };
  const states: OfferStateKind[] = [];
  for (let i = 0; i < counts.upcoming; i++) states.push('upcoming');
  for (let i = 0; i < counts.live; i++) states.push('live');
  for (let i = 0; i < counts.sold_out; i++) states.push('sold_out');
  for (let i = 0; i < counts.ended; i++) states.push('ended');
  return states;
}

function buildSeedDataset(now: Date): {
  offers: OfferRow[];
  units: UnitRow[];
  orders: OrderRow[];
  payments: PaymentRow[];
  webhookEvents: WebhookEventRow[];
  usage: UsageRow[];
  giftClaims: GiftClaimRow[];
} {
  const offers: OfferRow[] = [];
  const units: UnitRow[] = [];
  const orders: OrderRow[] = [];
  const payments: PaymentRow[] = [];
  const webhookEvents: WebhookEventRow[] = [];
  const usage: UsageRow[] = [];
  const giftClaims: GiftClaimRow[] = [];

  const players = ACCOUNT_SPECS.filter((a) => a.role === UserRole.PLAYER);

  // Track non-featured indices for staggering windows
  let nonFeaturedUpcomingIdx = 0;
  let liveIdx = 0;
  let endedIdx = 0;
  let legendaryPlaced = false;
  let giftPlaced = false;

  for (let gameIdx = 0; gameIdx < SEED_GAMES.length; gameIdx++) {
    const game = SEED_GAMES[gameIdx]!;
    const states = buildStateDistribution(gameIdx);

    // Per game: 15 numbered (2 sold_out + 13 non-sold_out), 35 pooled (3 sold_out + 32 non-sold_out)
    let soldOutNumberedRemaining = 2;
    let nonSoldOutNumberedRemaining = 13;
    let nonSoldOutOffersRemaining = 45; // 50 - 5 sold_out

    for (let i = 0; i < 50; i++) {
      const state = states[i]!;
      const globalIdx = gameIdx * 50 + i;
      const offerId = deterministicUuid('offer', `${game.slug}:${i}`);

      const isFeatured1 = gameIdx === 0 && i === 0;
      const isFeatured2 = gameIdx === 1 && i === 0;

      let category: Category = CATEGORIES[(i + gameIdx) % CATEGORIES.length]!;
      let stockType: StockType;

      if (isFeatured1) {
        category = Category.SKIN;
        stockType = StockType.NUMBERED;
        nonSoldOutNumberedRemaining--;
        nonSoldOutOffersRemaining--;
      } else if (isFeatured2) {
        category = Category.CURRENCY_PACK;
        stockType = StockType.POOLED;
        nonSoldOutOffersRemaining--;
      } else if (state === 'sold_out') {
        if (soldOutNumberedRemaining > 0) {
          stockType = StockType.NUMBERED;
          soldOutNumberedRemaining--;
        } else {
          stockType = StockType.POOLED;
        }
      } else {
        // Spread the remaining numbered offers deterministically across non-sold_out offers
        const shouldPickNumbered =
          nonSoldOutNumberedRemaining > 0 &&
          (nonSoldOutNumberedRemaining === nonSoldOutOffersRemaining ||
            (i % 3 === 1 && nonSoldOutNumberedRemaining > 0));
        if (shouldPickNumbered) {
          stockType = StockType.NUMBERED;
          nonSoldOutNumberedRemaining--;
        } else {
          stockType = StockType.POOLED;
        }
        nonSoldOutOffersRemaining--;
      }

      let totalStock: number;
      if (state === 'sold_out') {
        totalStock = 2 + (globalIdx % 3); // 2, 3, or 4
      } else if (isFeatured1) {
        totalStock = 100;
      } else if (isFeatured2) {
        totalStock = 2500;
      } else if (stockType === StockType.NUMBERED) {
        if (!legendaryPlaced && state === 'live' && category === Category.SKIN) {
          totalStock = 300;
          legendaryPlaced = true;
        } else {
          totalStock = NUMBERED_STOCK_SIZES[globalIdx % NUMBERED_STOCK_SIZES.length]!;
        }
      } else {
        totalStock = POOLED_STOCK_SIZES[globalIdx % POOLED_STOCK_SIZES.length]!;
      }

      let priceCents = PRICE_LADDER[globalIdx % PRICE_LADDER.length]!;
      let perPlayerLimit = state === 'sold_out' ? 5 : 1 + (globalIdx % 5);
      let { title, description } = buildOfferTitleAndDescription(game, category, stockType, i);

      if (isFeatured1) {
        title = "Astral Blade — Founder's Edition";
        description =
          'Serialized Astral Blade cosmetic in Aether Rift. Strictly limited to 100 numbered editions.';
        priceCents = 2499;
        perPlayerLimit = 2;
      } else if (isFeatured2) {
        title = 'Titan Core 5,000 Vault Pack';
        description =
          'High-capacity Titan Core currency allocation for Iron Horizon command operations.';
        priceCents = 4999;
        perPlayerLimit = 3;
      } else if (stockType === StockType.NUMBERED && totalStock === 300) {
        title = 'Aether Sovereign — Mythic Frame';
        description = `${game.name} flagship 300-serial legendary skin release.`;
        priceCents = 7999;
        perPlayerLimit = 1;
      }

      let opensAt: Date;
      let endsAt: Date;

      if (isFeatured1) {
        opensAt = addMs(now, 5 * MINUTE_MS);
        endsAt = addMs(now, 24 * HOUR_MS);
      } else if (isFeatured2) {
        opensAt = addMs(now, 15 * MINUTE_MS);
        endsAt = addMs(now, 24 * HOUR_MS);
      } else if (state === 'upcoming') {
        // Stagger remaining 22 upcoming offers between +30m and +7d
        const step = nonFeaturedUpcomingIdx++;
        const offsetMin = 30 + Math.floor((step * (7 * 24 * 60 - 60)) / 21);
        opensAt = addMs(now, offsetMin * MINUTE_MS);
        endsAt = addMs(opensAt, (24 + (step % 3) * 24) * HOUR_MS);
      } else if (state === 'live') {
        // Stagger 91 live offers: opens_at in [-48h, -10m], ends_at in [+6h, +7d]
        const step = liveIdx++;
        const openBackMin = 10 + Math.floor((step * (48 * 60 - 15)) / 90);
        const endAheadHours = 6 + Math.floor((step * (7 * 24 - 6)) / 90);
        opensAt = addMs(now, -openBackMin * MINUTE_MS);
        endsAt = addMs(now, endAheadHours * HOUR_MS);
      } else if (state === 'sold_out') {
        opensAt = addMs(now, -6 * HOUR_MS);
        endsAt = addMs(now, 18 * HOUR_MS);
      } else {
        // 20 ended offers: opens_at in [-14d, -4d], ends_at in [-3d, -1h]
        const step = endedIdx++;
        const openBackHours = 4 * 24 + Math.floor((step * (10 * 24)) / 19);
        const endBackHours = 1 + Math.floor((step * (3 * 24 - 2)) / 19);
        opensAt = addMs(now, -openBackHours * HOUR_MS);
        endsAt = addMs(now, -endBackHours * HOUR_MS);
      }

      const createdAt = addMs(opensAt, -24 * HOUR_MS);
      const isSoldOut = state === 'sold_out';

      offers.push({
        id: offerId,
        gameId: game.id,
        title,
        description,
        category,
        priceCents,
        stockType,
        totalStock,
        availableCount: isSoldOut ? 0 : totalStock,
        reservedCount: 0,
        soldCount: isSoldOut ? totalStock : 0,
        perPlayerLimit,
        opensAt,
        endsAt,
        createdAt,
      });

      if (!isSoldOut) {
        if (stockType === StockType.NUMBERED) {
          for (let serial = 1; serial <= totalStock; serial++) {
            units.push({
              offerId,
              serial,
              status: UnitStatus.AVAILABLE,
              orderId: null,
            });
          }
        }
        continue;
      }

      // Build consistent historical orders, payments, webhooks, usage, units, and gift claims for sold_out offers
      const usageByPlayer = new Map<string, number>();
      let remainingUnits = totalStock;
      let nextSerial = 1;
      let orderSeq = 0;

      while (remainingUnits > 0) {
        const orderKey = `${offerId}:${orderSeq}`;
        const orderId = deterministicUuid('order', orderKey);

        let buyer = players[(globalIdx + orderSeq) % players.length]!;
        let recipient = buyer;
        let quantity = remainingUnits >= 2 && orderSeq === 0 && giftPlaced ? 2 : 1;

        if (!giftPlaced) {
          buyer = players[0]!; // player1
          recipient = players[1]!; // player2
          quantity = 1;
          giftPlaced = true;
        }

        if (quantity > remainingUnits) {
          quantity = remainingUnits;
        }

        const orderSerials =
          stockType === StockType.NUMBERED
            ? Array.from({ length: quantity }, (_, idx) => nextSerial + idx)
            : null;

        if (orderSerials !== null) {
          for (const serial of orderSerials) {
            units.push({
              offerId,
              serial,
              status: UnitStatus.SOLD,
              orderId,
            });
          }
          nextSerial += quantity;
        }

        const orderCreatedAt = addMs(opensAt, 5 * MINUTE_MS + orderSeq * 10_000);
        const orderExpiresAt = addMs(orderCreatedAt, 7 * MINUTE_MS);
        const orderConfirmedAt = addMs(orderCreatedAt, 1 * MINUTE_MS);
        const amountCents = priceCents * quantity;
        const receiptId = deterministicReceiptId(orderKey);
        const idempotencyKey = deterministicUuid('idempotency', orderKey);

        orders.push({
          id: orderId,
          offerId,
          buyerId: buyer.id,
          recipientId: recipient.id,
          quantity,
          serials: orderSerials,
          amountCents,
          status: OrderStatus.CONFIRMED,
          expiresAt: orderExpiresAt,
          createdAt: orderCreatedAt,
          confirmedAt: orderConfirmedAt,
          idempotencyKey,
          receiptId,
        });

        const paymentId = deterministicUuid('payment', orderKey);
        payments.push({
          id: paymentId,
          orderId,
          amountCents,
          status: PayStatus.SUCCEEDED,
          createdAt: orderCreatedAt,
          updatedAt: orderConfirmedAt,
        });

        const providerEventId = `evt_seed_${deterministicUuid('event', orderKey)}`;
        webhookEvents.push({
          paymentId,
          providerEventId,
          eventType: 'payment.succeeded',
          payload: JSON.stringify({
            eventId: providerEventId,
            type: 'payment.succeeded',
            paymentId,
            amountCents,
          }),
          receivedAt: orderConfirmedAt,
          result: 'applied',
        });

        if (buyer.id !== recipient.id) {
          giftClaims.push({
            tokenHash: deterministicTokenHash(orderKey),
            orderId,
            expiresAt: addMs(orderConfirmedAt, 72 * HOUR_MS),
            claimedAt: addMs(orderConfirmedAt, 5 * MINUTE_MS),
          });
        }

        usageByPlayer.set(recipient.id, (usageByPlayer.get(recipient.id) ?? 0) + quantity);
        remainingUnits -= quantity;
        orderSeq++;
      }

      for (const [playerId, purchased] of usageByPlayer.entries()) {
        usage.push({
          offerId,
          playerId,
          held: 0,
          purchased,
        });
      }
    }
  }

  return { offers, units, orders, payments, webhookEvents, usage, giftClaims };
}

export async function seedDatabase(
  pool: pg.Pool,
  clock: Clock,
  options: SeedOptions = {},
): Promise<SeedResult> {
  const startedAt = performance.now();
  const now = clock.now();
  const reset = options.reset ?? false;

  if (!reset) {
    const preCheck = await pool.query<{ seeded: boolean }>(
      'SELECT EXISTS (SELECT 1 FROM games) AS seeded',
    );
    if (preCheck.rows[0]?.seeded) {
      const result: SeedResult = {
        seeded: false,
        games: 0,
        offers: 0,
        units: 0,
        users: 0,
        orders: 0,
      };
      const durationMs = Math.round(performance.now() - startedAt);
      options.logger?.info({ ...result, durationMs }, 'Database already seeded, skipping');
      return result;
    }
  }

  // Compute all scrypt password hashes before opening any DB connection/transaction.
  const passwordHashes = await Promise.all(
    ACCOUNT_SPECS.map((account) => hashPassword(account.password)),
  );
  const dataset = buildSeedDataset(now);

  const result = await withTransaction(pool, async (client): Promise<SeedResult> => {
    await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [SEED_LOCK_KEY]);

    if (!reset) {
      const existing = await client.query<{ seeded: boolean }>(
        'SELECT EXISTS (SELECT 1 FROM games) AS seeded',
      );
      if (existing.rows[0]?.seeded) {
        return {
          seeded: false,
          games: 0,
          offers: 0,
          units: 0,
          users: 0,
          orders: 0,
        };
      }
    } else {
      await client.query(`
        TRUNCATE TABLE
          gift_claims,
          webhook_events,
          payments,
          player_offer_usage,
          units,
          orders,
          offers,
          games,
          sessions,
          users
        CASCADE
      `);
    }

    await client.query(
      `INSERT INTO users (id, username, display_name, password_hash, role)
       SELECT * FROM UNNEST($1::uuid[], $2::text[], $3::text[], $4::text[], $5::user_role[])`,
      [
        ACCOUNT_SPECS.map((u) => u.id),
        ACCOUNT_SPECS.map((u) => u.username),
        ACCOUNT_SPECS.map((u) => u.displayName),
        passwordHashes,
        ACCOUNT_SPECS.map((u) => u.role),
      ],
    );

    await client.query(
      `INSERT INTO games (id, slug, name)
       SELECT * FROM UNNEST($1::uuid[], $2::text[], $3::text[])`,
      [SEED_GAMES.map((g) => g.id), SEED_GAMES.map((g) => g.slug), SEED_GAMES.map((g) => g.name)],
    );

    await client.query(
      `INSERT INTO offers (
         id, game_id, title, description, category, price_cents, stock_type,
         total_stock, available_count, reserved_count, sold_count, per_player_limit,
         opens_at, ends_at, created_at
       )
       SELECT * FROM UNNEST(
         $1::uuid[], $2::uuid[], $3::text[], $4::text[], $5::category[], $6::int[], $7::stock_type[],
         $8::int[], $9::int[], $10::int[], $11::int[], $12::int[],
         $13::timestamptz[], $14::timestamptz[], $15::timestamptz[]
       )`,
      [
        dataset.offers.map((o) => o.id),
        dataset.offers.map((o) => o.gameId),
        dataset.offers.map((o) => o.title),
        dataset.offers.map((o) => o.description),
        dataset.offers.map((o) => o.category),
        dataset.offers.map((o) => o.priceCents),
        dataset.offers.map((o) => o.stockType),
        dataset.offers.map((o) => o.totalStock),
        dataset.offers.map((o) => o.availableCount),
        dataset.offers.map((o) => o.reservedCount),
        dataset.offers.map((o) => o.soldCount),
        dataset.offers.map((o) => o.perPlayerLimit),
        dataset.offers.map((o) => o.opensAt.toISOString()),
        dataset.offers.map((o) => o.endsAt.toISOString()),
        dataset.offers.map((o) => o.createdAt.toISOString()),
      ],
    );

    if (dataset.orders.length > 0) {
      await client.query(
        `INSERT INTO orders (
           id, offer_id, buyer_id, recipient_id, quantity, serials, amount_cents,
           status, expires_at, created_at, confirmed_at, idempotency_key, receipt_id
         )
         SELECT
           id, offer_id, buyer_id, recipient_id, quantity, serials_raw::int[], amount_cents,
           status, expires_at, created_at, confirmed_at, idempotency_key, receipt_id
         FROM UNNEST(
           $1::uuid[], $2::uuid[], $3::uuid[], $4::uuid[], $5::int[], $6::text[], $7::int[],
           $8::order_status[], $9::timestamptz[], $10::timestamptz[], $11::timestamptz[], $12::uuid[], $13::text[]
         ) AS t(
           id, offer_id, buyer_id, recipient_id, quantity, serials_raw, amount_cents,
           status, expires_at, created_at, confirmed_at, idempotency_key, receipt_id
         )`,
        [
          dataset.orders.map((o) => o.id),
          dataset.orders.map((o) => o.offerId),
          dataset.orders.map((o) => o.buyerId),
          dataset.orders.map((o) => o.recipientId),
          dataset.orders.map((o) => o.quantity),
          dataset.orders.map((o) => (o.serials ? `{${o.serials.join(',')}}` : null)),
          dataset.orders.map((o) => o.amountCents),
          dataset.orders.map((o) => o.status),
          dataset.orders.map((o) => o.expiresAt.toISOString()),
          dataset.orders.map((o) => o.createdAt.toISOString()),
          dataset.orders.map((o) => o.confirmedAt.toISOString()),
          dataset.orders.map((o) => o.idempotencyKey),
          dataset.orders.map((o) => o.receiptId),
        ],
      );
    }

    if (dataset.units.length > 0) {
      await client.query(
        `INSERT INTO units (offer_id, serial, status, order_id)
         SELECT * FROM UNNEST($1::uuid[], $2::int[], $3::unit_status[], $4::uuid[])`,
        [
          dataset.units.map((u) => u.offerId),
          dataset.units.map((u) => u.serial),
          dataset.units.map((u) => u.status),
          dataset.units.map((u) => u.orderId),
        ],
      );
    }

    if (dataset.usage.length > 0) {
      await client.query(
        `INSERT INTO player_offer_usage (offer_id, player_id, held, purchased)
         SELECT * FROM UNNEST($1::uuid[], $2::uuid[], $3::int[], $4::int[])`,
        [
          dataset.usage.map((u) => u.offerId),
          dataset.usage.map((u) => u.playerId),
          dataset.usage.map((u) => u.held),
          dataset.usage.map((u) => u.purchased),
        ],
      );
    }

    if (dataset.payments.length > 0) {
      await client.query(
        `INSERT INTO payments (id, order_id, amount_cents, status, created_at, updated_at)
         SELECT * FROM UNNEST($1::uuid[], $2::uuid[], $3::int[], $4::pay_status[], $5::timestamptz[], $6::timestamptz[])`,
        [
          dataset.payments.map((p) => p.id),
          dataset.payments.map((p) => p.orderId),
          dataset.payments.map((p) => p.amountCents),
          dataset.payments.map((p) => p.status),
          dataset.payments.map((p) => p.createdAt.toISOString()),
          dataset.payments.map((p) => p.updatedAt.toISOString()),
        ],
      );
    }

    if (dataset.webhookEvents.length > 0) {
      await client.query(
        `INSERT INTO webhook_events (payment_id, provider_event_id, event_type, payload, received_at, result)
         SELECT * FROM UNNEST($1::uuid[], $2::text[], $3::text[], $4::jsonb[], $5::timestamptz[], $6::text[])`,
        [
          dataset.webhookEvents.map((w) => w.paymentId),
          dataset.webhookEvents.map((w) => w.providerEventId),
          dataset.webhookEvents.map((w) => w.eventType),
          dataset.webhookEvents.map((w) => w.payload),
          dataset.webhookEvents.map((w) => w.receivedAt.toISOString()),
          dataset.webhookEvents.map((w) => w.result),
        ],
      );
    }

    if (dataset.giftClaims.length > 0) {
      await client.query(
        `INSERT INTO gift_claims (token_hash, order_id, expires_at, claimed_at)
         SELECT * FROM UNNEST($1::bytea[], $2::uuid[], $3::timestamptz[], $4::timestamptz[])`,
        [
          dataset.giftClaims.map((g) => g.tokenHash),
          dataset.giftClaims.map((g) => g.orderId),
          dataset.giftClaims.map((g) => g.expiresAt.toISOString()),
          dataset.giftClaims.map((g) => g.claimedAt.toISOString()),
        ],
      );
    }

    return {
      seeded: true,
      games: SEED_GAMES.length,
      offers: dataset.offers.length,
      units: dataset.units.length,
      users: ACCOUNT_SPECS.length,
      orders: dataset.orders.length,
    };
  });

  const durationMs = Math.round(performance.now() - startedAt);
  if (result.seeded) {
    options.logger?.info({ ...result, reset, durationMs }, 'Seeded database');
  } else {
    options.logger?.info({ ...result, durationMs }, 'Database already seeded, skipping');
  }

  return result;
}
