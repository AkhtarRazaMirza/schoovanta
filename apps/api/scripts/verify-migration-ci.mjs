import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import pg from 'pg';

const { Client } = pg;
const apiRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const migrationDirectory = resolve(apiRoot, 'drizzle');
const expectedDatabase = 'schoovanta_migration_test';
const expectedMigrationCount = 32;
const expectedFunctionCount = 30;
const expectedTriggerCount = 57;
const expectedExclusionCount = 5;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function parseCiDatabaseUrl(raw, expectedDb, label) {
  assert(typeof raw === 'string' && raw.length > 0, label + ' is required.');
  const url = new URL(raw);
  assert(['postgres:', 'postgresql:'].includes(url.protocol), label + ' must be PostgreSQL.');
  assert(
    ['localhost', '127.0.0.1'].includes(url.hostname),
    label + ' must use the local CI service host.',
  );
  assert(url.port === '5432', label + ' must use CI PostgreSQL port 5432.');
  assert(
    decodeURIComponent(url.username) === 'postgres',
    label + ' must use the CI postgres role.',
  );
  assert(url.pathname === '/' + expectedDb, label + ' must target database ' + expectedDb + '.');
  assert(url.search === '' && url.hash === '', label + ' must not contain connection overrides.');
  return url;
}

function run(command, args, cwd = apiRoot) {
  const result = spawnSync(command, args, { cwd, env: process.env, stdio: 'inherit' });
  if (result.error) throw result.error;
  assert(
    result.status === 0,
    command + ' ' + args.join(' ') + ' failed with exit code ' + result.status + '.',
  );
}

function uniqueMatches(files, pattern) {
  const values = new Set();
  for (const file of files) {
    let match;
    while ((match = pattern.exec(file.sql)) !== null) values.add(match[1]);
    pattern.lastIndex = 0;
  }
  return [...values].sort();
}

async function createDisposableDatabase(adminUrl) {
  const client = new Client({ connectionString: adminUrl });
  await client.connect();
  try {
    const existing = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [
      expectedDatabase,
    ]);
    assert(
      existing.rowCount === 0,
      'The migration verification database already exists; refusing to reuse it.',
    );
    await client.query('CREATE DATABASE schoovanta_migration_test');
  } finally {
    await client.end();
  }
}

async function assertEmptyDatabase(databaseUrl) {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const tables = await client.query(
      "SELECT count(*)::int AS count FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'S')",
    );
    assert(
      tables.rows[0].count === 0,
      'Migration target is not empty; refusing to run migrations.',
    );
    const ledger = await client.query(
      "SELECT to_regclass('drizzle.__drizzle_migrations') AS ledger",
    );
    assert(
      ledger.rows[0].ledger === null,
      'Migration ledger already exists; refusing to reuse the database.',
    );
  } finally {
    await client.end();
  }
}

async function loadMigrationSources() {
  const journal = JSON.parse(
    await readFile(resolve(migrationDirectory, 'meta/_journal.json'), 'utf8'),
  );
  assert(
    journal.entries.length === expectedMigrationCount,
    'Expected exactly ' + expectedMigrationCount + ' journal entries.',
  );
  const files = [];
  for (const entry of [...journal.entries].sort((a, b) => a.idx - b.idx)) {
    const filename = entry.tag + '.sql';
    const sql = await readFile(resolve(migrationDirectory, filename), 'utf8');
    files.push({
      tag: entry.tag,
      when: String(entry.when),
      filename,
      sql,
      hash: createHash('sha256').update(sql).digest('hex'),
    });
  }
  return files;
}

async function verifyMigrationLedger(databaseUrl, files) {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const result = await client.query(
      'SELECT hash, created_at::text AS created_at FROM drizzle.__drizzle_migrations ORDER BY created_at ASC',
    );
    assert(
      result.rows.length === files.length,
      'Migration ledger count does not match the journal.',
    );
    for (let index = 0; index < files.length; index += 1) {
      const expected = files[index];
      const actual = result.rows[index];
      assert(
        actual.hash === expected.hash,
        'Migration hash mismatch at ' + expected.filename + '.',
      );
      assert(
        actual.created_at === expected.when,
        'Migration timestamp mismatch at ' + expected.filename + '.',
      );
    }
  } finally {
    await client.end();
  }
}

async function verifyCustomSqlObjects(databaseUrl, files) {
  const functions = uniqueMatches(
    files,
    /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:(?:"?[\w$]+"?)\.)?"?([\w$]+)"?\s*\(/gi,
  );
  const triggers = uniqueMatches(files, /CREATE\s+(?:CONSTRAINT\s+)?TRIGGER\s+"?([\w$]+)"?/gi);
  const exclusions = uniqueMatches(files, /ADD\s+CONSTRAINT\s+"?([\w$]+)"?\s+EXCLUDE/gi);
  const extensions = uniqueMatches(
    files,
    /CREATE\s+EXTENSION(?:\s+IF\s+NOT\s+EXISTS)?\s+"?([\w$]+)"?/gi,
  );

  assert(
    functions.length === expectedFunctionCount,
    'SQL inventory parser found ' +
      functions.length +
      ' functions; expected ' +
      expectedFunctionCount +
      '.',
  );
  assert(
    triggers.length === expectedTriggerCount,
    'SQL inventory parser found ' +
      triggers.length +
      ' triggers; expected ' +
      expectedTriggerCount +
      '.',
  );
  assert(
    exclusions.length === expectedExclusionCount,
    'SQL inventory parser found ' +
      exclusions.length +
      ' exclusion constraints; expected ' +
      expectedExclusionCount +
      '.',
  );
  assert(
    extensions.includes('btree_gist'),
    'Migration source does not declare btree_gist as expected.',
  );

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const functionRows = await client.query(
      "SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.prokind = 'f' AND p.proname = ANY($1::text[])",
      [functions],
    );
    const foundFunctions = new Set(functionRows.rows.map((row) => row.proname));
    const missingFunctions = functions.filter((name) => !foundFunctions.has(name));
    assert(
      missingFunctions.length === 0,
      'Missing migrated functions: ' + missingFunctions.join(', '),
    );

    const triggerRows = await client.query(
      "SELECT t.tgname, t.tgenabled FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND NOT t.tgisinternal AND t.tgname = ANY($1::text[])",
      [triggers],
    );
    const foundTriggers = new Map(triggerRows.rows.map((row) => [row.tgname, row.tgenabled]));
    const missingTriggers = triggers.filter((name) => !foundTriggers.has(name));
    const disabledTriggers = triggers.filter(
      (name) => foundTriggers.has(name) && foundTriggers.get(name) === 'D',
    );
    assert(
      missingTriggers.length === 0,
      'Missing migrated triggers: ' + missingTriggers.join(', '),
    );
    assert(
      disabledTriggers.length === 0,
      'Disabled migrated triggers: ' + disabledTriggers.join(', '),
    );

    const exclusionRows = await client.query(
      "SELECT conname, convalidated FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND contype = 'x' AND conname = ANY($1::text[])",
      [exclusions],
    );
    const foundExclusions = new Map(
      exclusionRows.rows.map((row) => [row.conname, row.convalidated]),
    );
    const missingExclusions = exclusions.filter((name) => !foundExclusions.has(name));
    const unvalidatedExclusions = exclusions.filter(
      (name) => foundExclusions.has(name) && !foundExclusions.get(name),
    );
    assert(
      missingExclusions.length === 0,
      'Missing exclusion constraints: ' + missingExclusions.join(', '),
    );
    assert(
      unvalidatedExclusions.length === 0,
      'Unvalidated exclusion constraints: ' + unvalidatedExclusions.join(', '),
    );

    const extensionRows = await client.query(
      'SELECT extname FROM pg_extension WHERE extname = ANY($1::text[])',
      [extensions],
    );
    const foundExtensions = new Set(extensionRows.rows.map((row) => row.extname));
    const missingExtensions = extensions.filter((name) => !foundExtensions.has(name));
    assert(
      missingExtensions.length === 0,
      'Missing PostgreSQL extensions: ' + missingExtensions.join(', '),
    );

    console.log(
      'Custom SQL verified: ' +
        functions.length +
        ' functions, ' +
        triggers.length +
        ' enabled triggers, ' +
        exclusions.length +
        ' validated exclusion constraints, and ' +
        extensions.join(', ') +
        '.',
    );
  } finally {
    await client.end();
  }
}

async function verifyApiReadiness(databaseUrl) {
  run('pnpm', ['run', 'build']);
  const port = '4187';
  const baseUrl = 'http://127.0.0.1:' + port;
  const child = spawn('node', ['dist/index.js'], {
    cwd: apiRoot,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      APP_ENV: 'development',
      NEXT_PUBLIC_APP_ENV: 'development',
      DEV_AUTH_BYPASS: 'false',
      NEXT_PUBLIC_DEV_PREVIEW: 'false',
      PORT: port,
      CLIENT_URL: 'http://localhost:3000',
      DATABASE_URL: databaseUrl,
    },
    stdio: 'inherit',
  });

  try {
    let ready = false;
    let lastError = 'API did not become ready.';
    for (let attempt = 0; attempt < 40; attempt += 1) {
      if (child.exitCode !== null)
        throw new Error('API process exited before readiness with code ' + child.exitCode + '.');
      try {
        const response = await fetch(baseUrl + '/api/v1/ready', {
          signal: AbortSignal.timeout(1500),
        });
        if (response.status === 200) {
          const payload = await response.json();
          if (payload?.data?.status === 'ready') {
            ready = true;
            break;
          }
          lastError = 'Readiness endpoint returned an unexpected response body.';
        } else {
          lastError = 'Readiness endpoint returned HTTP ' + response.status + '.';
        }
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
      }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 500));
    }
    assert(ready, lastError);
    console.log('Migration-backed API readiness passed at ' + baseUrl + '/api/v1/ready.');
  } finally {
    child.kill('SIGTERM');
    await Promise.race([
      new Promise((resolveExit) => child.once('exit', resolveExit)),
      new Promise((resolveDelay) => setTimeout(resolveDelay, 5000)),
    ]);
    if (child.exitCode === null) child.kill('SIGKILL');
  }
}

async function main() {
  assert(
    process.env.GITHUB_ACTIONS === 'true',
    'This migration verifier may run only inside GitHub Actions.',
  );
  assert(
    process.env.GITHUB_JOB === 'migration-verify',
    'This migration verifier may run only in the migration-verify job.',
  );
  assert(
    process.env.SCHOOVANTA_MIGRATION_VERIFY === 'true',
    'Explicit CI migration-verification flag is required.',
  );

  const databaseUrl = process.env.DATABASE_URL;
  const adminUrl = process.env.SCHOOVANTA_MIGRATION_ADMIN_DATABASE_URL;
  parseCiDatabaseUrl(databaseUrl, expectedDatabase, 'DATABASE_URL');
  parseCiDatabaseUrl(adminUrl, 'postgres', 'SCHOOVANTA_MIGRATION_ADMIN_DATABASE_URL');

  await createDisposableDatabase(adminUrl);
  await assertEmptyDatabase(databaseUrl);

  const files = await loadMigrationSources();
  run('pnpm', ['exec', 'drizzle-kit', 'migrate', '--config=drizzle.config.ts']);
  await verifyMigrationLedger(databaseUrl, files);
  await verifyCustomSqlObjects(databaseUrl, files);
  await verifyApiReadiness(databaseUrl);
  console.log(
    'Clean disposable migration verification passed for ' + files.length + ' migrations.',
  );
}

main().catch((error) => {
  console.error('CI migration verification failed:', error);
  process.exitCode = 1;
});
