import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

export const TENANT_OWNED_TABLES = [
  'academic_sessions',
  'attendance_corrections',
  'attendance_records',
  'attendance_sessions',
  'audit_events',
  'class_offerings',
  'daily_payment_reconciliations',
  'fee_assignments',
  'fee_categories',
  'fee_payments',
  'fee_plan_items',
  'fee_plan_versions',
  'fee_plans',
  'fee_records',
  'financial_events',
  'financial_ledger_entries',
  'financial_periods',
  'guardian_contacts',
  'guardian_relationships',
  'import_batches',
  'import_rows',
  'institution_invitations',
  'institution_memberships',
  'institution_owner_seats',
  'institution_payment_methods',
  'institution_settings',
  'membership_roles',
  'payment_allocation_reversals',
  'payment_allocations',
  'payment_receipt_voids',
  'payment_receipts',
  'payment_refunds',
  'receipt_sequences',
  'school_classes',
  'section_offerings',
  'section_transfer_requests',
  'sections',
  'staff',
  'student_enrollments',
  'student_placements',
  'students',
  'support_access_action_approvals',
  'support_access_grant_resources',
  'support_access_grants',
  'teacher_assignments',
] as const;

export const GLOBAL_SHARED_TABLES = [
  'account_lockouts',
  'email_delivery_outbox',
  'institutions',
  'password_reset_tokens',
  'platform_backup_codes',
  'platform_permissions',
  'platform_role_assignments',
  'platform_role_permissions',
  'platform_totp_factors',
  'school_permissions',
  'school_role_permissions',
  'security_notification_outbox',
  'session_refresh_tokens',
  'sessions',
  'users',
] as const;

export const OPTIONAL_INSTITUTION_SCOPE_EXCEPTIONS: Readonly<Record<string, string>> = {
  platform_audit_events:
    'Shared platform audit stream: institution_id is optional for global platform events; any support-access grant reference requires institution_id via platform_audit_support_grant_requires_institution_check and is paired with a composite tenant FK.',
  platform_mfa_challenges:
    'Shared platform MFA challenge: institution_id is optional context; the schema declares ON DELETE SET NULL so the challenge remains scoped to the platform user/factor if the institution is removed.',
  school_registration_requests:
    'Global public registration record: institution_id is nullable and is populated only after Platform Owner approval creates the institution.',
};

export interface SchemaOwnershipInventories {
  tenantOwned: readonly string[];
  globalShared: readonly string[];
  optionalInstitutionScope: Readonly<Record<string, string>>;
}

export const DEFAULT_SCHEMA_OWNERSHIP_INVENTORIES: SchemaOwnershipInventories = {
  tenantOwned: TENANT_OWNED_TABLES,
  globalShared: GLOBAL_SHARED_TABLES,
  optionalInstitutionScope: OPTIONAL_INSTITUTION_SCOPE_EXCEPTIONS,
};

export interface SchemaColumnRow {
  table_name: string;
  column_name: string;
  not_null: boolean;
}

export interface SchemaForeignKeyRow {
  table_name: string;
  constraint_name: string;
  referenced_table: string;
  source_columns: string[];
  referenced_columns: string[];
  delete_action: string;
  validated: boolean;
}

export interface SchemaIndexRow {
  table_name: string;
  index_name: string;
  is_unique: boolean;
  is_primary: boolean;
  columns: string[];
  predicate: string | null;
}

export interface SchemaCheckRow {
  table_name: string;
  constraint_name: string;
  definition: string;
  validated: boolean;
}

export interface SchemaCatalogSnapshot {
  drizzleTables: ReadonlyMap<string, string>;
  pgTables: readonly string[];
  columns: readonly SchemaColumnRow[];
  foreignKeys: readonly SchemaForeignKeyRow[];
  indexes: readonly SchemaIndexRow[];
  checks: readonly SchemaCheckRow[];
}

export interface SchemaAuditSummary {
  drizzleTableCount: number;
  pgTableCount: number;
  tenantOwnedCount: number;
  globalSharedCount: number;
  optionalScopeCount: number;
  compositeTenantFkCount: number;
  tenantUniqueIndexCount: number;
}

export interface SchemaAuditResult {
  issues: string[];
  markdown: string;
  summary: SchemaAuditSummary;
}

export function collectDrizzleSchemaTables(
  directory: string,
  schemaRoot = directory,
  tables = new Map<string, string>(),
): Map<string, string> {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      collectDrizzleSchemaTables(path, schemaRoot, tables);
      continue;
    }
    if (!entry.isFile() || !entry.name.endsWith('.ts')) continue;
    const source = readFileSync(path, 'utf8');
    for (const match of source.matchAll(/pgTable\(\s*['"]([^'"]+)['"]/g)) {
      tables.set(match[1], relative(schemaRoot, path));
    }
  }
  return tables;
}

function cell(value: string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  return String(value).replaceAll('|', '\\|').replaceAll('\n', '<br>');
}

function describeModule(sourcePath: string | undefined, tableName: string): string {
  if (sourcePath) return sourcePath.split('/')[0] ?? tableName;
  return tableName.split('_')[0] ?? tableName;
}

function isPositionalCompositeTenantFk(fk: SchemaForeignKeyRow): boolean {
  if (fk.source_columns.length <= 1 || fk.source_columns.length !== fk.referenced_columns.length) {
    return false;
  }
  const sourceIdx = fk.source_columns.indexOf('institution_id');
  const referencedIdx = fk.referenced_columns.indexOf('institution_id');
  return sourceIdx !== -1 && referencedIdx !== -1 && sourceIdx === referencedIdx;
}

function stripOuterParens(expr: string): string {
  let cur = expr.trim();
  while (cur.startsWith('(') && cur.endsWith(')')) {
    let depth = 0;
    let wrapsAll = true;
    for (let i = 0; i < cur.length; i++) {
      if (cur[i] === '(') depth++;
      else if (cur[i] === ')') depth--;
      if (depth === 0 && i < cur.length - 1) {
        wrapsAll = false;
        break;
      }
    }
    if (!wrapsAll) break;
    cur = cur.slice(1, -1).trim();
  }
  return cur;
}

function isValidSupportGrantRequiresInstitutionCheck(definition: string): boolean {
  const normalized = definition
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^check\s*\((.*)\)$/i, '$1')
    .trim();
  const expr = stripOuterParens(normalized);
  const parts = expr.split(/\s+or\s+/i).map(stripOuterParens);
  if (parts.length !== 2) return false;
  return (
    parts.includes('support_access_grant_id is null') &&
    parts.includes('institution_id is not null')
  );
}

function fkDescription(fk: SchemaForeignKeyRow): string {
  const source = fk.source_columns.join(', ');
  const target = fk.referenced_columns.join(', ');
  const shape = isPositionalCompositeTenantFk(fk)
    ? 'tenant-composite'
    : fk.source_columns.length > 1
      ? 'composite'
      : 'single-column';
  return `${fk.constraint_name}: (${source}) → ${fk.referenced_table} (${target}); ON DELETE ${fk.delete_action}; ${shape}`;
}

export function evaluateSchemaAudit(
  catalog: SchemaCatalogSnapshot,
  inventories: SchemaOwnershipInventories = DEFAULT_SCHEMA_OWNERSHIP_INVENTORIES,
  auditedAt: string = new Date().toISOString(),
): SchemaAuditResult {
  const issues: string[] = [];

  const tenantSet = new Set<string>();
  const globalSet = new Set<string>();
  const optionalKeys = Object.keys(inventories.optionalInstitutionScope).sort();
  const optionalSet = new Set<string>(optionalKeys);

  for (const name of inventories.tenantOwned) {
    if (tenantSet.has(name)) {
      issues.push(`${name}: duplicate entry in tenantOwned inventory`);
    }
    tenantSet.add(name);
  }
  for (const name of inventories.globalShared) {
    if (globalSet.has(name)) {
      issues.push(`${name}: duplicate entry in globalShared inventory`);
    }
    globalSet.add(name);
  }

  for (const name of tenantSet) {
    if (globalSet.has(name)) {
      issues.push(`${name}: ownership inventories are not disjoint (tenantOwned & globalShared)`);
    }
    if (optionalSet.has(name)) {
      issues.push(
        `${name}: ownership inventories are not disjoint (tenantOwned & optionalInstitutionScope)`,
      );
    }
  }
  for (const name of globalSet) {
    if (optionalSet.has(name)) {
      issues.push(
        `${name}: ownership inventories are not disjoint (globalShared & optionalInstitutionScope)`,
      );
    }
  }

  if (optionalKeys.length !== 3) {
    issues.push(
      `optionalInstitutionScope must contain exactly 3 reviewed exceptions (found ${optionalKeys.length}: ${optionalKeys.join(', ')})`,
    );
  }

  const reviewedUnion = new Set<string>([...tenantSet, ...globalSet, ...optionalSet]);
  const drizzleSet = new Set<string>(catalog.drizzleTables.keys());
  const pgSet = new Set<string>(catalog.pgTables);

  for (const name of [...drizzleSet].sort()) {
    if (!pgSet.has(name)) {
      issues.push(`${name}: present in Drizzle schema but missing from PostgreSQL public tables`);
    }
    if (!reviewedUnion.has(name)) {
      issues.push(
        `${name}: present in Drizzle schema but missing from reviewed ownership inventory`,
      );
    }
  }
  for (const name of [...pgSet].sort()) {
    if (!drizzleSet.has(name)) {
      issues.push(`${name}: present in PostgreSQL public tables but missing from Drizzle schema`);
    }
    if (!reviewedUnion.has(name)) {
      issues.push(
        `${name}: present in PostgreSQL public tables but missing from reviewed ownership inventory`,
      );
    }
  }
  for (const name of [...reviewedUnion].sort()) {
    if (!drizzleSet.has(name)) {
      issues.push(
        `${name}: present in reviewed ownership inventory but missing from Drizzle schema`,
      );
    }
    if (!pgSet.has(name)) {
      issues.push(
        `${name}: present in reviewed ownership inventory but missing from PostgreSQL public tables`,
      );
    }
  }

  const columnsByTable = new Map<string, SchemaColumnRow[]>();
  for (const row of catalog.columns) {
    const list = columnsByTable.get(row.table_name);
    if (list) list.push(row);
    else columnsByTable.set(row.table_name, [row]);
  }
  const fksByTable = new Map<string, SchemaForeignKeyRow[]>();
  for (const row of catalog.foreignKeys) {
    const list = fksByTable.get(row.table_name);
    if (list) list.push(row);
    else fksByTable.set(row.table_name, [row]);
  }
  const indexesByTable = new Map<string, SchemaIndexRow[]>();
  for (const row of catalog.indexes) {
    const list = indexesByTable.get(row.table_name);
    if (list) list.push(row);
    else indexesByTable.set(row.table_name, [row]);
  }
  const checksByTable = new Map<string, SchemaCheckRow[]>();
  for (const row of catalog.checks) {
    const list = checksByTable.get(row.table_name);
    if (list) list.push(row);
    else checksByTable.set(row.table_name, [row]);
  }

  const allTablesSorted = [...new Set([...drizzleSet, ...pgSet, ...reviewedUnion])].sort();
  const rows: string[] = [];

  for (const tableName of allTablesSorted) {
    const sourcePath = catalog.drizzleTables.get(tableName);
    const columns = columnsByTable.get(tableName) ?? [];
    const institutionColumn = columns.find((column) => column.column_name === 'institution_id');
    const fks = fksByTable.get(tableName) ?? [];
    const indexes = indexesByTable.get(tableName) ?? [];
    const checks = checksByTable.get(tableName) ?? [];

    const parentInstitutionFk = fks.some(
      (fk) =>
        fk.referenced_table === 'institutions' &&
        fk.source_columns.length === 1 &&
        fk.source_columns[0] === 'institution_id' &&
        fk.referenced_columns[0] === 'id',
    );

    let ownershipLabel = 'Unclassified';
    let institutionIdLabel = institutionColumn
      ? institutionColumn.not_null
        ? 'NOT NULL'
        : 'NULLABLE'
      : 'N/A';

    if (tenantSet.has(tableName)) {
      ownershipLabel = 'Tenant-owned';
      institutionIdLabel = 'NOT NULL';
      if (!institutionColumn) {
        issues.push(`${tableName}: expected tenant-owned table is missing institution_id`);
        institutionIdLabel = 'MISSING';
      } else if (!institutionColumn.not_null) {
        issues.push(`${tableName}: tenant-owned table has nullable institution_id`);
        institutionIdLabel = 'NULLABLE (INVALID)';
      }
      if (!parentInstitutionFk) {
        issues.push(`${tableName}: missing direct institution_id → institutions.id FK`);
      }
    } else if (optionalSet.has(tableName)) {
      ownershipLabel = 'Shared / optional institution scope';
      institutionIdLabel = 'NULLABLE (intentional)';
      if (!institutionColumn) {
        issues.push(
          `${tableName}: declared optional-scope exception is missing institution_id column`,
        );
        institutionIdLabel = 'MISSING';
      } else if (institutionColumn.not_null) {
        issues.push(
          `${tableName}: declared optional-scope exception is no longer nullable (institution_id is NOT NULL)`,
        );
        institutionIdLabel = 'NOT NULL (DRIFT)';
      }
      if (!parentInstitutionFk) {
        issues.push(
          `${tableName}: optional-scope exception is missing direct institution_id → institutions.id FK`,
        );
      }
      if (tableName === 'platform_audit_events') {
        const supportGrantCheck = checks.find(
          (check) =>
            check.constraint_name === 'platform_audit_support_grant_requires_institution_check',
        );
        if (!supportGrantCheck) {
          issues.push(
            'platform_audit_events: missing required check constraint platform_audit_support_grant_requires_institution_check',
          );
        } else {
          if (!supportGrantCheck.validated) {
            issues.push(
              'platform_audit_events: check constraint platform_audit_support_grant_requires_institution_check is not validated',
            );
          }
          if (!isValidSupportGrantRequiresInstitutionCheck(supportGrantCheck.definition)) {
            issues.push(
              `platform_audit_events: check constraint platform_audit_support_grant_requires_institution_check does not enforce support_access_grant_id IS NULL OR institution_id IS NOT NULL (${supportGrantCheck.definition})`,
            );
          }
        }
      }
      if (tableName === 'platform_mfa_challenges') {
        const institutionColumnFks = fks.filter((fk) =>
          fk.source_columns.includes('institution_id'),
        );
        if (institutionColumnFks.length !== 1) {
          issues.push(
            `platform_mfa_challenges: expected exactly one institution_id foreign key, found ${institutionColumnFks.length}`,
          );
        }
        const mfaInstitutionFk = institutionColumnFks[0];
        if (mfaInstitutionFk) {
          const hasExpectedShape =
            mfaInstitutionFk.source_columns.length === 1 &&
            mfaInstitutionFk.source_columns[0] === 'institution_id' &&
            mfaInstitutionFk.referenced_table === 'institutions' &&
            mfaInstitutionFk.referenced_columns.length === 1 &&
            mfaInstitutionFk.referenced_columns[0] === 'id';
          if (!hasExpectedShape) {
            issues.push(
              `platform_mfa_challenges.${mfaInstitutionFk.constraint_name}: institution_id FK must be exactly (institution_id) → institutions(id)`,
            );
          }
          if (mfaInstitutionFk.delete_action !== 'SET NULL') {
            issues.push(
              `platform_mfa_challenges.${mfaInstitutionFk.constraint_name}: institution_id FK must use ON DELETE SET NULL (found ON DELETE ${mfaInstitutionFk.delete_action})`,
            );
          }
        } else {
          issues.push(
            'platform_mfa_challenges: missing direct institution_id → institutions.id FK with ON DELETE SET NULL',
          );
        }
      }
    } else if (globalSet.has(tableName)) {
      ownershipLabel = 'Global / shared';
      institutionIdLabel = 'N/A';
      if (institutionColumn) {
        issues.push(
          `${tableName}: global/shared table unexpectedly has institution_id (${institutionColumn.not_null ? 'NOT NULL' : 'NULLABLE'})`,
        );
        institutionIdLabel = institutionColumn.not_null
          ? 'NOT NULL (UNEXPECTED)'
          : 'NULLABLE (UNEXPECTED)';
      }
    }

    const compositeTenantFks = fks.filter(isPositionalCompositeTenantFk);
    const tenantUniqueIndexes = indexes.filter(
      (index) => index.is_unique && index.columns.includes('institution_id'),
    );

    const fkText = fks.length ? fks.map(fkDescription).join('<br>') : '—';
    const uniqueText = tenantUniqueIndexes.length
      ? tenantUniqueIndexes
          .map(
            (index) =>
              `${index.index_name} (${index.columns.join(', ')})${index.predicate ? ` WHERE ${index.predicate}` : ''}`,
          )
          .join('<br>')
      : '—';
    const checkText = checks.length
      ? checks
          .map(
            (check) =>
              `${check.constraint_name}: ${check.definition}${check.validated ? '' : ' [NOT VALID]'}`,
          )
          .join('<br>')
      : '—';

    rows.push(
      `| ${cell(tableName)} | ${cell(describeModule(sourcePath, tableName))} | ${ownershipLabel} | ${institutionIdLabel} | ${cell(compositeTenantFks.map((fk) => fk.constraint_name).join('<br>') || '—')} | ${cell(uniqueText)} | ${cell(checkText)} | ${cell(fkText)} |`,
    );
  }

  for (const fk of catalog.foreignKeys) {
    const sourceHasTenant = Boolean(
      (columnsByTable.get(fk.table_name) ?? []).find(
        (column) => column.column_name === 'institution_id',
      ),
    );
    const targetHasTenant = Boolean(
      (columnsByTable.get(fk.referenced_table) ?? []).find(
        (column) => column.column_name === 'institution_id',
      ),
    );
    if (sourceHasTenant && targetHasTenant && !isPositionalCompositeTenantFk(fk)) {
      const sourceIdx = fk.source_columns.indexOf('institution_id');
      const referencedIdx = fk.referenced_columns.indexOf('institution_id');
      if (sourceIdx !== -1 && referencedIdx !== -1 && sourceIdx !== referencedIdx) {
        issues.push(
          `${fk.table_name}.${fk.constraint_name}: tenant-owned reference to ${fk.referenced_table} has mispaired institution_id ordinal positions (source=${sourceIdx}, referenced=${referencedIdx})`,
        );
      } else {
        issues.push(
          `${fk.table_name}.${fk.constraint_name}: tenant-owned reference to ${fk.referenced_table} is not composite tenant-scoped`,
        );
      }
    }
    if (!fk.validated) {
      issues.push(`${fk.table_name}.${fk.constraint_name}: FK is not validated`);
    }
  }

  const compositeTenantFkCount = catalog.foreignKeys.filter(isPositionalCompositeTenantFk).length;
  const tenantUniqueIndexCount = catalog.indexes.filter(
    (index) => index.is_unique && index.columns.includes('institution_id'),
  ).length;

  const inventoryMatch =
    drizzleSet.size === pgSet.size &&
    drizzleSet.size === reviewedUnion.size &&
    [...drizzleSet].every((t) => pgSet.has(t) && reviewedUnion.has(t));

  const lines: string[] = [
    '# Day 7 — Reproducible 63-table PostgreSQL schema audit',
    '',
    `- Audited at: ${auditedAt}`,
    '- Source inventory: all Drizzle pgTable declarations under apps/api/src/db/schema.',
    `- Drizzle tables: ${drizzleSet.size}; PostgreSQL public tables: ${pgSet.size}; reviewed inventory: ${reviewedUnion.size}; inventory match: ${inventoryMatch ? 'PASS' : 'FAIL'}.`,
    `- Tenant-owned tables (institution_id NOT NULL): ${tenantSet.size}.`,
    `- Global/shared tables (no institution_id): ${globalSet.size}.`,
    `- Shared/optional-scope tables (institution_id nullable): ${optionalSet.size}.`,
    `- Composite tenant-scope foreign keys: ${compositeTenantFkCount}.`,
    `- Tenant-local unique indexes: ${tenantUniqueIndexCount}.`,
    `- Audit invariant issues: ${issues.length}.`,
    '',
    'The matrix reports actual catalog metadata. “—” means no matching catalog object was found; it is not an inferred approval. Global/shared tables have no institution_id column. Shared/optional-scope tables are documented exceptions. Tenant-owned references between tenant-owned tables are checked for paired composite institution scope.',
    '',
    '| Table | Module | Ownership | institution_id | Composite tenant FKs | Tenant-local unique indexes | Check constraints | Foreign keys and ON DELETE |',
    '|---|---|---|---|---|---|---|---|',
    ...rows,
    '',
    '## Explicit optional-scope exceptions',
    ...Object.entries(inventories.optionalInstitutionScope).map(
      ([tableName, rationale]) => `- ${tableName}: ${rationale}`,
    ),
    '',
    '## Invariant findings',
  ];

  if (issues.length) {
    for (const issue of issues) {
      lines.push(`- FAIL: ${issue}`);
    }
  } else {
    lines.push(
      '- PASS: reviewed ownership inventories (45 tenant-owned, 15 global/shared, 3 optional-scope) are disjoint and match Drizzle and PostgreSQL.',
    );
    lines.push(
      '- PASS: every tenant-owned table has NOT NULL institution_id and a direct institution FK.',
    );
    lines.push('- PASS: every global/shared table has no institution_id column.');
    lines.push(
      '- PASS: the three nullable institution_id shared tables are explicitly classified as optional-scope exceptions, not tenant-owned row tables.',
    );
    lines.push(
      '- PASS: every FK between tenant-owned tables includes institution_id at the same ordinal position on both sides.',
    );
    lines.push(
      '- PASS: optional-scope exception invariants hold (platform_audit_events support-grant check validated; platform_mfa_challenges institution FK uses ON DELETE SET NULL).',
    );
    lines.push('- PASS: all foreign keys are validated.');
  }

  return {
    issues,
    markdown: lines.join('\n'),
    summary: {
      drizzleTableCount: drizzleSet.size,
      pgTableCount: pgSet.size,
      tenantOwnedCount: tenantSet.size,
      globalSharedCount: globalSet.size,
      optionalScopeCount: optionalSet.size,
      compositeTenantFkCount,
      tenantUniqueIndexCount,
    },
  };
}
