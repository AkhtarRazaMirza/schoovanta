const databaseUrl = process.env.DATABASE_URL;
const explicitTestDatabaseUrl = process.env.SCHOOVANTA_TEST_DATABASE_URL;
const disposableTestDatabaseOptIn = process.env.SCHOOVANTA_ALLOW_DISPOSABLE_DB_TESTS;

if (disposableTestDatabaseOptIn !== 'true') {
  throw new Error(
    'Database integration tests are disabled by default. Set SCHOOVANTA_ALLOW_DISPOSABLE_DB_TESTS=true only for a disposable test database.',
  );
}

if (!databaseUrl || !explicitTestDatabaseUrl || databaseUrl !== explicitTestDatabaseUrl) {
  throw new Error(
    'Database integration tests require DATABASE_URL to exactly match the explicitly supplied SCHOOVANTA_TEST_DATABASE_URL.',
  );
}

let parsedDatabaseUrl: URL;

try {
  parsedDatabaseUrl = new URL(databaseUrl);
} catch {
  throw new Error('The explicitly supplied test database URL is invalid.');
}

const databaseName = decodeURIComponent(parsedDatabaseUrl.pathname.replace(/^\//, ''));
const safeHostnames = new Set(['localhost', '127.0.0.1', '::1', 'postgres']);

if (
  !['postgres:', 'postgresql:'].includes(parsedDatabaseUrl.protocol) ||
  !safeHostnames.has(parsedDatabaseUrl.hostname) ||
  !/(^|[_-])test([_-]|$)/i.test(databaseName) ||
  /(^|[_-])(dev|development|prod|production)([_-]|$)/i.test(databaseName)
) {
  throw new Error(
    'Refusing database integration tests: the target must be a local disposable PostgreSQL database with "test" in its database name.',
  );
}
