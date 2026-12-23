import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import '../src/config/env.js';
import {
  collectDrizzleSchemaTables,
  DEFAULT_SCHEMA_OWNERSHIP_INVENTORIES,
  evaluateSchemaAudit,
  type SchemaCheckRow,
  type SchemaColumnRow,
  type SchemaForeignKeyRow,
  type SchemaIndexRow,
} from '../src/db/schema-audit.js';

const { Pool } = pg;
const here = fileURLToPath(new URL('.', import.meta.url));
const schemaRoot = join(here, '../src/db/schema');

function parsePgArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === 'string' && value.startsWith('{') && value.endsWith('}')) {
    const inner = value.slice(1, -1);
    return inner ? inner.split(',') : [];
  }
  return [];
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  try {
    const drizzleTables = collectDrizzleSchemaTables(schemaRoot);
    const client = await pool.connect();
    try {
      const tablesResult = await client.query<{ table_name: string }>(`
        SELECT c.relname AS table_name
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
        ORDER BY c.relname
      `);
      const columnsResult = await client.query<SchemaColumnRow>(`
        SELECT c.relname AS table_name, a.attname AS column_name, a.attnotnull AS not_null
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.oid
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
          AND a.attnum > 0 AND NOT a.attisdropped
        ORDER BY c.relname, a.attnum
      `);
      const foreignKeysResult = await client.query<
        Omit<SchemaForeignKeyRow, 'source_columns' | 'referenced_columns'> & {
          source_columns: unknown;
          referenced_columns: unknown;
        }
      >(`
        SELECT con.oid, source_table.relname AS table_name, con.conname AS constraint_name,
               target_table.relname AS referenced_table,
               array_agg(source_attr.attname ORDER BY source_key.ordinality) AS source_columns,
               array_agg(target_attr.attname ORDER BY source_key.ordinality) AS referenced_columns,
               CASE con.confdeltype
                 WHEN 'a' THEN 'NO ACTION'
                 WHEN 'r' THEN 'RESTRICT'
                 WHEN 'c' THEN 'CASCADE'
                 WHEN 'n' THEN 'SET NULL'
                 WHEN 'd' THEN 'SET DEFAULT'
               END AS delete_action,
               con.convalidated AS validated
        FROM pg_constraint con
        JOIN pg_class source_table ON source_table.oid = con.conrelid
        JOIN pg_namespace source_ns ON source_ns.oid = source_table.relnamespace
        JOIN pg_class target_table ON target_table.oid = con.confrelid
        JOIN LATERAL unnest(con.conkey) WITH ORDINALITY AS source_key(attnum, ordinality) ON true
        JOIN LATERAL unnest(con.confkey) WITH ORDINALITY AS target_key(attnum, ordinality)
          ON target_key.ordinality = source_key.ordinality
        JOIN pg_attribute source_attr
          ON source_attr.attrelid = con.conrelid AND source_attr.attnum = source_key.attnum
        JOIN pg_attribute target_attr
          ON target_attr.attrelid = con.confrelid AND target_attr.attnum = target_key.attnum
        WHERE con.contype = 'f' AND source_ns.nspname = 'public'
        GROUP BY con.oid, source_table.relname, con.conname, target_table.relname, con.confdeltype, con.convalidated
        ORDER BY source_table.relname, con.conname
      `);
      const indexesResult = await client.query<
        Omit<SchemaIndexRow, 'columns'> & { columns: unknown }
      >(`
        SELECT table_class.relname AS table_name, index_class.relname AS index_name,
               index_data.indisunique AS is_unique, index_data.indisprimary AS is_primary,
               array_agg(pg_get_indexdef(index_data.indexrelid, key_column.ordinality::int, true)
                         ORDER BY key_column.ordinality) AS columns,
               pg_get_expr(index_data.indpred, index_data.indrelid) AS predicate
        FROM pg_index index_data
        JOIN pg_class table_class ON table_class.oid = index_data.indrelid
        JOIN pg_namespace table_ns ON table_ns.oid = table_class.relnamespace
        JOIN pg_class index_class ON index_class.oid = index_data.indexrelid
        JOIN LATERAL generate_series(1, index_data.indnkeyatts) AS key_column(ordinality) ON true
        WHERE table_ns.nspname = 'public'
        GROUP BY table_class.relname, index_class.relname, index_data.indisunique,
                 index_data.indisprimary, index_data.indpred, index_data.indrelid, index_data.indexrelid
        ORDER BY table_class.relname, index_class.relname
      `);
      const checksResult = await client.query<SchemaCheckRow>(`
        SELECT table_class.relname AS table_name, con.conname AS constraint_name,
               pg_get_constraintdef(con.oid, true) AS definition, con.convalidated AS validated
        FROM pg_constraint con
        JOIN pg_class table_class ON table_class.oid = con.conrelid
        JOIN pg_namespace table_ns ON table_ns.oid = table_class.relnamespace
        WHERE con.contype = 'c' AND table_ns.nspname = 'public'
        ORDER BY table_class.relname, con.conname
      `);

      const foreignKeys: SchemaForeignKeyRow[] = foreignKeysResult.rows.map((row) => ({
        ...row,
        source_columns: parsePgArray(row.source_columns),
        referenced_columns: parsePgArray(row.referenced_columns),
      }));
      const indexes: SchemaIndexRow[] = indexesResult.rows.map((row) => ({
        ...row,
        columns: parsePgArray(row.columns),
      }));

      const result = evaluateSchemaAudit(
        {
          drizzleTables,
          pgTables: tablesResult.rows.map((row) => row.table_name),
          columns: columnsResult.rows,
          foreignKeys,
          indexes,
          checks: checksResult.rows,
        },
        DEFAULT_SCHEMA_OWNERSHIP_INVENTORIES,
      );

      console.log(result.markdown);
      if (result.issues.length > 0) {
        process.exitCode = 1;
      }
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Schema audit failed.');
  process.exitCode = 1;
});
