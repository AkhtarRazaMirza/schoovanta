import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  collectDrizzleSchemaTables,
  DEFAULT_SCHEMA_OWNERSHIP_INVENTORIES,
  evaluateSchemaAudit,
  GLOBAL_SHARED_TABLES,
  OPTIONAL_INSTITUTION_SCOPE_EXCEPTIONS,
  TENANT_OWNED_TABLES,
  type SchemaCatalogSnapshot,
  type SchemaCheckRow,
  type SchemaColumnRow,
  type SchemaForeignKeyRow,
  type SchemaIndexRow,
} from '../src/db/schema-audit.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const schemaRoot = join(here, '../src/db/schema');

function buildValidCatalogSnapshot(): SchemaCatalogSnapshot {
  const drizzleTables = collectDrizzleSchemaTables(schemaRoot);
  const pgTables = [...drizzleTables.keys()].sort();
  const columns: SchemaColumnRow[] = [];
  const foreignKeys: SchemaForeignKeyRow[] = [];
  const indexes: SchemaIndexRow[] = [];
  const checks: SchemaCheckRow[] = [];

  for (const tableName of TENANT_OWNED_TABLES) {
    columns.push(
      { table_name: tableName, column_name: 'id', not_null: true },
      { table_name: tableName, column_name: 'institution_id', not_null: true },
    );
    foreignKeys.push({
      table_name: tableName,
      constraint_name: `${tableName}_institution_fk`,
      referenced_table: 'institutions',
      source_columns: ['institution_id'],
      referenced_columns: ['id'],
      delete_action: 'NO ACTION',
      validated: true,
    });
  }

  for (const tableName of GLOBAL_SHARED_TABLES) {
    columns.push({ table_name: tableName, column_name: 'id', not_null: true });
  }

  for (const tableName of Object.keys(OPTIONAL_INSTITUTION_SCOPE_EXCEPTIONS)) {
    columns.push(
      { table_name: tableName, column_name: 'id', not_null: true },
      { table_name: tableName, column_name: 'institution_id', not_null: false },
    );
    foreignKeys.push({
      table_name: tableName,
      constraint_name:
        tableName === 'platform_mfa_challenges'
          ? 'platform_mfa_challenges_institution_id_institutions_id_fk'
          : 'platform_audit_institution_fk',
      referenced_table: 'institutions',
      source_columns: ['institution_id'],
      referenced_columns: ['id'],
      delete_action: tableName === 'platform_mfa_challenges' ? 'SET NULL' : 'NO ACTION',
      validated: true,
    });
  }

  checks.push({
    table_name: 'platform_audit_events',
    constraint_name: 'platform_audit_support_grant_requires_institution_check',
    definition: 'CHECK (support_access_grant_id IS NULL OR institution_id IS NOT NULL)',
    validated: true,
  });

  return {
    drizzleTables,
    pgTables,
    columns,
    foreignKeys,
    indexes,
    checks,
  };
}

describe('Schema ownership audit (D7-REV-001)', () => {
  it('defines disjoint inventories whose union matches all 63 Drizzle schema tables', () => {
    const drizzleTables = collectDrizzleSchemaTables(schemaRoot);
    const tenantSet = new Set<string>(TENANT_OWNED_TABLES);
    const globalSet = new Set<string>(GLOBAL_SHARED_TABLES);
    const optionalKeys = Object.keys(OPTIONAL_INSTITUTION_SCOPE_EXCEPTIONS);
    const optionalSet = new Set<string>(optionalKeys);

    expect(TENANT_OWNED_TABLES.length).toBe(45);
    expect(GLOBAL_SHARED_TABLES.length).toBe(15);
    expect(optionalKeys.sort()).toEqual([
      'platform_audit_events',
      'platform_mfa_challenges',
      'school_registration_requests',
    ]);

    expect(tenantSet.size).toBe(TENANT_OWNED_TABLES.length);
    expect(globalSet.size).toBe(GLOBAL_SHARED_TABLES.length);
    for (const tableName of tenantSet) {
      expect(globalSet.has(tableName)).toBe(false);
      expect(optionalSet.has(tableName)).toBe(false);
    }
    for (const tableName of globalSet) {
      expect(optionalSet.has(tableName)).toBe(false);
    }

    const union = new Set<string>([...tenantSet, ...globalSet, ...optionalSet]);
    expect(union.size).toBe(63);
    expect([...union].sort()).toEqual([...drizzleTables.keys()].sort());
  });

  it('passes when a valid 63-table catalog matches the reviewed ownership inventories', () => {
    const result = evaluateSchemaAudit(
      buildValidCatalogSnapshot(),
      DEFAULT_SCHEMA_OWNERSHIP_INVENTORIES,
      '2026-12-23T00:00:00.000Z',
    );
    expect(result.issues).toEqual([]);
    expect(result.summary.drizzleTableCount).toBe(63);
    expect(result.summary.pgTableCount).toBe(63);
    expect(result.summary.tenantOwnedCount).toBe(45);
    expect(result.summary.globalSharedCount).toBe(15);
    expect(result.summary.optionalScopeCount).toBe(3);
  });

  it('fails if an expected tenant-owned table loses its institution_id column', () => {
    const catalog = buildValidCatalogSnapshot();
    const mutated: SchemaCatalogSnapshot = {
      ...catalog,
      columns: catalog.columns.filter(
        (col) => !(col.table_name === 'students' && col.column_name === 'institution_id'),
      ),
      foreignKeys: catalog.foreignKeys.filter((fk) => fk.table_name !== 'students'),
    };
    const result = evaluateSchemaAudit(mutated);
    expect(
      result.issues.some((i) =>
        i.includes('students: expected tenant-owned table is missing institution_id'),
      ),
    ).toBe(true);
  });

  it('fails if a tenant-owned table has a nullable institution_id column', () => {
    const catalog = buildValidCatalogSnapshot();
    const mutated: SchemaCatalogSnapshot = {
      ...catalog,
      columns: catalog.columns.map((col) =>
        col.table_name === 'fee_records' && col.column_name === 'institution_id'
          ? { ...col, not_null: false }
          : col,
      ),
    };
    const result = evaluateSchemaAudit(mutated);
    expect(
      result.issues.some((i) =>
        i.includes('fee_records: tenant-owned table has nullable institution_id'),
      ),
    ).toBe(true);
  });

  it('fails if a tenant-owned table is missing its direct institution_id -> institutions.id FK', () => {
    const catalog = buildValidCatalogSnapshot();
    const mutated: SchemaCatalogSnapshot = {
      ...catalog,
      foreignKeys: catalog.foreignKeys.filter((fk) => fk.table_name !== 'academic_sessions'),
    };
    const result = evaluateSchemaAudit(mutated);
    expect(
      result.issues.some((i) =>
        i.includes('academic_sessions: missing direct institution_id → institutions.id FK'),
      ),
    ).toBe(true);
  });

  it('fails if a global/shared table unexpectedly gains an institution_id column', () => {
    const catalog = buildValidCatalogSnapshot();
    const mutated: SchemaCatalogSnapshot = {
      ...catalog,
      columns: [
        ...catalog.columns,
        { table_name: 'users', column_name: 'institution_id', not_null: true },
      ],
    };
    const result = evaluateSchemaAudit(mutated);
    expect(
      result.issues.some((i) =>
        i.includes('users: global/shared table unexpectedly has institution_id'),
      ),
    ).toBe(true);
  });

  it('fails if an optional-scope exception changes to NOT NULL or disappears', () => {
    const catalog = buildValidCatalogSnapshot();
    const mutatedNotNull: SchemaCatalogSnapshot = {
      ...catalog,
      columns: catalog.columns.map((col) =>
        col.table_name === 'platform_audit_events' && col.column_name === 'institution_id'
          ? { ...col, not_null: true }
          : col,
      ),
    };
    const resNotNull = evaluateSchemaAudit(mutatedNotNull);
    expect(
      resNotNull.issues.some((i) =>
        i.includes(
          'platform_audit_events: declared optional-scope exception is no longer nullable',
        ),
      ),
    ).toBe(true);

    const mutatedMissingCol: SchemaCatalogSnapshot = {
      ...catalog,
      columns: catalog.columns.filter(
        (col) =>
          !(col.table_name === 'platform_mfa_challenges' && col.column_name === 'institution_id'),
      ),
    };
    const resMissingCol = evaluateSchemaAudit(mutatedMissingCol);
    expect(
      resMissingCol.issues.some((i) =>
        i.includes(
          'platform_mfa_challenges: declared optional-scope exception is missing institution_id',
        ),
      ),
    ).toBe(true);
  });

  it('fails if ownership inventories overlap or drift from Drizzle/PostgreSQL table sets', () => {
    const catalog = buildValidCatalogSnapshot();

    // Overlap between tenantOwned and globalShared
    const overlapResult = evaluateSchemaAudit(catalog, {
      ...DEFAULT_SCHEMA_OWNERSHIP_INVENTORIES,
      globalShared: [...GLOBAL_SHARED_TABLES, 'students'],
    });
    expect(
      overlapResult.issues.some((i) =>
        i.includes('students: ownership inventories are not disjoint'),
      ),
    ).toBe(true);

    // Extra unclassified table in Drizzle and PostgreSQL
    const extraDrizzle = new Map(catalog.drizzleTables);
    extraDrizzle.set('unreviewed_table', 'tenant/unreviewed.ts');
    const driftResult = evaluateSchemaAudit({
      ...catalog,
      drizzleTables: extraDrizzle,
      pgTables: [...catalog.pgTables, 'unreviewed_table'],
    });
    expect(
      driftResult.issues.some((i) =>
        i.includes(
          'unreviewed_table: present in Drizzle schema but missing from reviewed ownership inventory',
        ),
      ),
    ).toBe(true);
    expect(
      driftResult.issues.some((i) =>
        i.includes(
          'unreviewed_table: present in PostgreSQL public tables but missing from reviewed ownership inventory',
        ),
      ),
    ).toBe(true);
  });

  it('preserves composite-FK and validated-FK checks', () => {
    const catalog = buildValidCatalogSnapshot();
    const mutated: SchemaCatalogSnapshot = {
      ...catalog,
      foreignKeys: [
        ...catalog.foreignKeys,
        {
          table_name: 'attendance_records',
          constraint_name: 'attendance_records_bad_fk',
          referenced_table: 'students',
          source_columns: ['student_id'],
          referenced_columns: ['id'],
          delete_action: 'NO ACTION',
          validated: false,
        },
      ],
    };
    const result = evaluateSchemaAudit(mutated);
    expect(
      result.issues.some((i) =>
        i.includes(
          'attendance_records.attendance_records_bad_fk: tenant-owned reference to students is not composite tenant-scoped',
        ),
      ),
    ).toBe(true);
    expect(
      result.issues.some((i) =>
        i.includes('attendance_records.attendance_records_bad_fk: FK is not validated'),
      ),
    ).toBe(true);
  });
});

describe('Composite tenant-FK positional validation (D7-REV-002)', () => {
  it('accepts correctly paired positional composite tenant FKs', () => {
    const catalog = buildValidCatalogSnapshot();
    const withCompositeFks: SchemaCatalogSnapshot = {
      ...catalog,
      foreignKeys: [
        ...catalog.foreignKeys,
        {
          table_name: 'attendance_records',
          constraint_name: 'attendance_record_student_tenant_fk',
          referenced_table: 'students',
          source_columns: ['institution_id', 'student_id'],
          referenced_columns: ['institution_id', 'id'],
          delete_action: 'NO ACTION',
          validated: true,
        },
        {
          table_name: 'fee_records',
          constraint_name: 'fee_record_student_tail_tenant_fk',
          referenced_table: 'students',
          source_columns: ['student_id', 'institution_id'],
          referenced_columns: ['id', 'institution_id'],
          delete_action: 'NO ACTION',
          validated: true,
        },
      ],
    };

    const result = evaluateSchemaAudit(withCompositeFks);
    expect(result.issues).toEqual([]);
    expect(result.summary.compositeTenantFkCount).toBe(2);
  });

  it('rejects mispaired tenant columns at different ordinal positions', () => {
    const catalog = buildValidCatalogSnapshot();
    const mispaired: SchemaCatalogSnapshot = {
      ...catalog,
      foreignKeys: [
        ...catalog.foreignKeys,
        {
          table_name: 'attendance_records',
          constraint_name: 'attendance_records_mispaired_fk',
          referenced_table: 'students',
          source_columns: ['institution_id', 'student_id'],
          referenced_columns: ['id', 'institution_id'],
          delete_action: 'NO ACTION',
          validated: true,
        },
      ],
    };

    const result = evaluateSchemaAudit(mispaired);
    expect(result.issues.length).toBeGreaterThan(0);
    expect(result.summary.compositeTenantFkCount).toBe(0);
    expect(
      result.issues.some(
        (issue) =>
          issue.includes('attendance_records.attendance_records_mispaired_fk') &&
          issue.includes('mispaired'),
      ),
    ).toBe(true);
  });

  it('rejects composite FKs missing institution_id on source or referenced side', () => {
    const catalog = buildValidCatalogSnapshot();
    const missingSourceTenant: SchemaCatalogSnapshot = {
      ...catalog,
      foreignKeys: [
        ...catalog.foreignKeys,
        {
          table_name: 'attendance_records',
          constraint_name: 'attendance_records_no_source_tenant_fk',
          referenced_table: 'students',
          source_columns: ['student_id', 'academic_session_id'],
          referenced_columns: ['id', 'institution_id'],
          delete_action: 'NO ACTION',
          validated: true,
        },
      ],
    };
    expect(evaluateSchemaAudit(missingSourceTenant).issues.length).toBeGreaterThan(0);
    expect(evaluateSchemaAudit(missingSourceTenant).summary.compositeTenantFkCount).toBe(0);

    const missingReferencedTenant: SchemaCatalogSnapshot = {
      ...catalog,
      foreignKeys: [
        ...catalog.foreignKeys,
        {
          table_name: 'attendance_records',
          constraint_name: 'attendance_records_no_ref_tenant_fk',
          referenced_table: 'students',
          source_columns: ['institution_id', 'student_id'],
          referenced_columns: ['id', 'admission_number'],
          delete_action: 'NO ACTION',
          validated: true,
        },
      ],
    };
    expect(evaluateSchemaAudit(missingReferencedTenant).issues.length).toBeGreaterThan(0);
    expect(evaluateSchemaAudit(missingReferencedTenant).summary.compositeTenantFkCount).toBe(0);
  });

  it('rejects a non-composite single-column FK between tenant-owned tables', () => {
    const catalog = buildValidCatalogSnapshot();
    const nonComposite: SchemaCatalogSnapshot = {
      ...catalog,
      foreignKeys: [
        ...catalog.foreignKeys,
        {
          table_name: 'attendance_records',
          constraint_name: 'attendance_records_single_col_tenant_fk',
          referenced_table: 'students',
          source_columns: ['institution_id'],
          referenced_columns: ['institution_id'],
          delete_action: 'NO ACTION',
          validated: true,
        },
      ],
    };

    const result = evaluateSchemaAudit(nonComposite);
    expect(result.issues.length).toBeGreaterThan(0);
    expect(result.summary.compositeTenantFkCount).toBe(0);
  });
});

describe('Optional-scope exception invariants (D7-REV-003)', () => {
  it('accepts parenthesized equivalent PostgreSQL check constraint definitions', () => {
    const catalog = buildValidCatalogSnapshot();
    const parenthesized: SchemaCatalogSnapshot = {
      ...catalog,
      checks: catalog.checks.map((check) =>
        check.constraint_name === 'platform_audit_support_grant_requires_institution_check'
          ? {
              ...check,
              definition:
                'CHECK (((support_access_grant_id IS NULL) OR (institution_id IS NOT NULL)))',
            }
          : check,
      ),
    };
    expect(evaluateSchemaAudit(parenthesized).issues).toEqual([]);
  });

  it('fails when platform_audit_events support-grant check constraint is missing', () => {
    const catalog = buildValidCatalogSnapshot();
    const missingCheck: SchemaCatalogSnapshot = {
      ...catalog,
      checks: catalog.checks.filter(
        (check) =>
          check.constraint_name !== 'platform_audit_support_grant_requires_institution_check',
      ),
    };
    const result = evaluateSchemaAudit(missingCheck);
    expect(result.issues.length).toBeGreaterThan(0);
    expect(
      result.issues.some((issue) =>
        issue.includes('platform_audit_support_grant_requires_institution_check'),
      ),
    ).toBe(true);
  });

  it('fails when platform_audit_events support-grant check constraint is not validated', () => {
    const catalog = buildValidCatalogSnapshot();
    const unvalidatedCheck: SchemaCatalogSnapshot = {
      ...catalog,
      checks: catalog.checks.map((check) =>
        check.constraint_name === 'platform_audit_support_grant_requires_institution_check'
          ? { ...check, validated: false }
          : check,
      ),
    };
    const result = evaluateSchemaAudit(unvalidatedCheck);
    expect(result.issues.length).toBeGreaterThan(0);
    expect(result.issues.some((issue) => issue.includes('not validated'))).toBe(true);
  });

  it('fails when platform_audit_events support-grant check definition is weakened', () => {
    const catalog = buildValidCatalogSnapshot();
    for (const badDef of [
      'CHECK (true)',
      'CHECK (support_access_grant_id IS NOT NULL OR institution_id IS NOT NULL)',
      'CHECK (support_access_grant_id IS NULL AND institution_id IS NOT NULL)',
    ]) {
      const weakened: SchemaCatalogSnapshot = {
        ...catalog,
        checks: catalog.checks.map((check) =>
          check.constraint_name === 'platform_audit_support_grant_requires_institution_check'
            ? { ...check, definition: badDef }
            : check,
        ),
      };
      const result = evaluateSchemaAudit(weakened);
      expect(result.issues.length).toBeGreaterThan(0);
    }
  });

  it('fails when platform_mfa_challenges has a duplicate conflicting institution_id FK', () => {
    const catalog = buildValidCatalogSnapshot();
    const validFk = catalog.foreignKeys.find(
      (fk) =>
        fk.table_name === 'platform_mfa_challenges' && fk.source_columns.includes('institution_id'),
    );
    expect(validFk).toBeDefined();
    const duplicateConflictingFk: SchemaForeignKeyRow = {
      ...validFk!,
      constraint_name: 'platform_mfa_challenges_institution_id_restrict_fk',
      delete_action: 'RESTRICT',
    };
    const duplicated: SchemaCatalogSnapshot = {
      ...catalog,
      foreignKeys: [...catalog.foreignKeys, duplicateConflictingFk],
    };
    const result = evaluateSchemaAudit(duplicated);
    expect(
      result.issues.some((issue) =>
        issue.includes('expected exactly one institution_id foreign key, found 2'),
      ),
    ).toBe(true);
  });

  it('fails when platform_mfa_challenges institution FK is missing, mistargeted, wrong columns, or wrong delete action', () => {
    const catalog = buildValidCatalogSnapshot();

    // Missing FK
    const missingFk: SchemaCatalogSnapshot = {
      ...catalog,
      foreignKeys: catalog.foreignKeys.filter((fk) => fk.table_name !== 'platform_mfa_challenges'),
    };
    expect(evaluateSchemaAudit(missingFk).issues.length).toBeGreaterThan(0);

    // Wrong target table
    const wrongTarget: SchemaCatalogSnapshot = {
      ...catalog,
      foreignKeys: catalog.foreignKeys.map((fk) =>
        fk.table_name === 'platform_mfa_challenges' ? { ...fk, referenced_table: 'users' } : fk,
      ),
    };
    expect(evaluateSchemaAudit(wrongTarget).issues.length).toBeGreaterThan(0);

    // Wrong columns
    const wrongColumns: SchemaCatalogSnapshot = {
      ...catalog,
      foreignKeys: catalog.foreignKeys.map((fk) =>
        fk.table_name === 'platform_mfa_challenges'
          ? { ...fk, source_columns: ['user_id'], referenced_columns: ['id'] }
          : fk,
      ),
    };
    expect(evaluateSchemaAudit(wrongColumns).issues.length).toBeGreaterThan(0);

    // Wrong delete action (RESTRICT, CASCADE, NO ACTION)
    for (const badAction of ['RESTRICT', 'CASCADE', 'NO ACTION']) {
      const wrongDeleteAction: SchemaCatalogSnapshot = {
        ...catalog,
        foreignKeys: catalog.foreignKeys.map((fk) =>
          fk.table_name === 'platform_mfa_challenges' ? { ...fk, delete_action: badAction } : fk,
        ),
      };
      const result = evaluateSchemaAudit(wrongDeleteAction);
      expect(result.issues.length).toBeGreaterThan(0);
      expect(result.issues.some((issue) => issue.includes('ON DELETE SET NULL'))).toBe(true);
    }
  });
});
