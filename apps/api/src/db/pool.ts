import pg from 'pg';

export interface PoolConfig {
  DATABASE_URL: string;
  DB_POOL_MAX: number;
}

export interface CreatePoolOptions {
  onError?: (err: Error) => void;
}

export function createPool(config: PoolConfig, options?: CreatePoolOptions): pg.Pool {
  const pool = new pg.Pool({
    connectionString: config.DATABASE_URL,
    max: config.DB_POOL_MAX,
    connectionTimeoutMillis: 10_000,
    application_name: 'dropvault-api',
    options:
      '-c lock_timeout=3000 -c statement_timeout=5000 -c idle_in_transaction_session_timeout=10000',
  });

  // Prevent unhandled EventEmitter 'error' crashes when an idle client disconnects.
  pool.on(
    'error',
    options?.onError ??
      ((err: Error) => {
        console.error('Idle PostgreSQL client error', err);
      }),
  );

  return pool;
}

export async function withTransaction<T>(
  pool: pg.Pool,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let destroyClient = false;
  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      destroyClient = true;
    }
    throw err;
  } finally {
    client.release(destroyClient);
  }
}
