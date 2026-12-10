CREATE TYPE user_role    AS ENUM ('player', 'admin');
CREATE TYPE category     AS ENUM ('currency_pack', 'skin', 'bundle', 'battle_pass');
CREATE TYPE stock_type   AS ENUM ('pooled', 'numbered');
CREATE TYPE unit_status  AS ENUM ('available', 'reserved', 'sold');
CREATE TYPE order_status AS ENUM ('reserved', 'confirmed', 'expired', 'payment_failed');
CREATE TYPE pay_status   AS ENUM ('pending', 'succeeded', 'failed', 'refund_pending', 'refunded');

CREATE TABLE users (
  id uuid PRIMARY KEY,
  username text UNIQUE NOT NULL,
  display_name text NOT NULL,
  password_hash text NOT NULL,              -- node:crypto scrypt, no native deps
  role user_role NOT NULL DEFAULT 'player'
);

CREATE TABLE sessions (
  token_hash bytea PRIMARY KEY,             -- sha256 of 32-byte random cookie value
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user_id_idx ON sessions (user_id);
CREATE INDEX sessions_expires_at_idx ON sessions (expires_at);

CREATE TABLE games (
  id uuid PRIMARY KEY,
  slug text UNIQUE NOT NULL,
  name text NOT NULL
);

CREATE TABLE offers (
  id uuid PRIMARY KEY,
  game_id uuid NOT NULL REFERENCES games (id),
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  category category NOT NULL,
  price_cents int NOT NULL CHECK (price_cents > 0),
  stock_type stock_type NOT NULL,
  total_stock int NOT NULL CHECK (total_stock > 0),
  available_count int NOT NULL CHECK (available_count >= 0),
  reserved_count int NOT NULL DEFAULT 0 CHECK (reserved_count >= 0),
  sold_count int NOT NULL DEFAULT 0 CHECK (sold_count >= 0),
  per_player_limit int NOT NULL CHECK (per_player_limit >= 1),
  opens_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL,
  CHECK (available_count + reserved_count + sold_count = total_stock),
  CHECK (ends_at > opens_at)
);
CREATE INDEX offers_opens_at_idx ON offers (opens_at);
CREATE INDEX offers_game_category_idx ON offers (game_id, category);
CREATE INDEX offers_price_cents_idx ON offers (price_cents);

CREATE TABLE orders (                       -- = reservation ledger
  id uuid PRIMARY KEY,
  offer_id uuid NOT NULL REFERENCES offers (id),
  buyer_id uuid NOT NULL REFERENCES users (id),
  recipient_id uuid NOT NULL REFERENCES users (id),
  quantity int NOT NULL CHECK (quantity >= 1),
  serials int[],                            -- immutable snapshot for history (numbered only)
  amount_cents int NOT NULL CHECK (amount_cents > 0),
  status order_status NOT NULL DEFAULT 'reserved',
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL,
  confirmed_at timestamptz,
  idempotency_key uuid NOT NULL,            -- from the Idempotency-Key header on reserve
  receipt_id text UNIQUE,                   -- 'rcpt_' + base64url(16 random bytes), set on confirm
  UNIQUE (buyer_id, idempotency_key),
  CHECK (expires_at > created_at),
  CHECK ((status = 'confirmed') = (receipt_id IS NOT NULL)),
  CHECK ((status = 'confirmed') = (confirmed_at IS NOT NULL))
);
CREATE INDEX orders_due_idx ON orders (expires_at) WHERE status = 'reserved';
CREATE INDEX orders_recipient_created_idx ON orders (recipient_id, created_at DESC);
CREATE INDEX orders_buyer_created_idx ON orders (buyer_id, created_at DESC);
CREATE INDEX orders_offer_created_idx ON orders (offer_id, created_at DESC);

CREATE TABLE units (                        -- numbered stock only
  offer_id uuid NOT NULL REFERENCES offers (id),
  serial int NOT NULL CHECK (serial >= 1),
  status unit_status NOT NULL DEFAULT 'available',
  order_id uuid REFERENCES orders (id),
  PRIMARY KEY (offer_id, serial),
  CHECK ((status = 'available') = (order_id IS NULL))
);
CREATE INDEX units_order_id_idx ON units (order_id) WHERE order_id IS NOT NULL;
CREATE INDEX units_available_idx ON units (offer_id, serial) WHERE status = 'available';

CREATE TABLE player_offer_usage (
  offer_id uuid NOT NULL REFERENCES offers (id),
  player_id uuid NOT NULL REFERENCES users (id),
  held int NOT NULL DEFAULT 0 CHECK (held >= 0),
  purchased int NOT NULL DEFAULT 0 CHECK (purchased >= 0),
  PRIMARY KEY (offer_id, player_id)
);

CREATE TABLE payments (
  id uuid PRIMARY KEY,                      -- also the provider-side reference
  order_id uuid UNIQUE NOT NULL REFERENCES orders (id),
  amount_cents int NOT NULL CHECK (amount_cents > 0),
  status pay_status NOT NULL DEFAULT 'pending',
  refund_ref text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE INDEX payments_refund_pending_idx ON payments (updated_at) WHERE status = 'refund_pending';

CREATE TABLE webhook_events (
  id bigserial PRIMARY KEY,
  payment_id uuid REFERENCES payments (id),
  provider_event_id text NOT NULL,
  event_type text NOT NULL,
  payload jsonb NOT NULL,
  received_at timestamptz NOT NULL,
  result text NOT NULL CHECK (
    result IN ('applied', 'duplicate', 'ignored_stale', 'late_refund', 'unknown_payment')
  )
);
CREATE INDEX webhook_events_payment_received_idx ON webhook_events (payment_id, received_at);

CREATE TABLE gift_claims (
  token_hash bytea PRIMARY KEY,             -- sha256 of 32-byte token; raw token only in the link
  order_id uuid UNIQUE NOT NULL REFERENCES orders (id),
  expires_at timestamptz NOT NULL,
  claimed_at timestamptz
);
