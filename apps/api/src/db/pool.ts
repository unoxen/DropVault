import pg from 'pg';

export interface PoolConfig {
  DATABASE_URL: string;
  DB_POOL_MAX: number;
}

export function createPool(config: PoolConfig): pg.Pool {
  return new pg.Pool({
    connectionString: config.DATABASE_URL,
    max: config.DB_POOL_MAX,
    connectionTimeoutMillis: 10_000,
    application_name: 'dropvault-api',
    options:
      '-c lock_timeout=3000 -c statement_timeout=5000 -c idle_in_transaction_session_timeout=10000',
  });
}

export async function withTransaction<T>(
  pool: pg.Pool,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
