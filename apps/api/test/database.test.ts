import { afterAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { db, pool } from '../src/config/db.js';

describe('PostgreSQL database connection', () => {
  afterAll(async () => {
    await pool.end();
  });

  it('executes a query through the Drizzle client', async () => {
    const result = await db.execute(sql`select 1 as value`);

    expect(result.rows[0]).toMatchObject({ value: 1 });
  });
});
