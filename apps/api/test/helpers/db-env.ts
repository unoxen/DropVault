export function getTestDatabaseUrl(suiteName: string): string | undefined {
  const databaseUrl = process.env.DATABASE_URL;
  const requireDb = process.env.CI === 'true' || process.env.REQUIRE_DB === 'true';

  if (!databaseUrl) {
    if (requireDb) {
      throw new Error(`${suiteName} requires DATABASE_URL when CI=true or REQUIRE_DB=true`);
    }
    console.warn(`Skipping ${suiteName}: DATABASE_URL is unset`);
  }

  return databaseUrl;
}
