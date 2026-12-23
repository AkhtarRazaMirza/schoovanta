import { check, date, foreignKey, pgTable, uniqueIndex, varchar } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { idColumn, createdAtColumn, institutionIdColumn } from '../common/columns.js';
import { academicSessionStatusEnum } from '../common/enums.js';
import { institutions } from '../tenant/institutions.js';
export const academicSessions = pgTable(
  'academic_sessions',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    name: varchar('name', { length: 80 }).notNull(),
    startsOn: date('starts_on').notNull(),
    endsOn: date('ends_on').notNull(),
    status: academicSessionStatusEnum('status').default('planned').notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'academic_session_institution_fk',
    }),
    uniqueIndex('academic_session_name_unique').on(t.institutionId, t.name),
    uniqueIndex('academic_session_tenant_id_unique').on(t.institutionId, t.id),
    check(
      'academic_session_april_march_check',
      sql`extract(month from ${t.startsOn}) = 4 AND extract(day from ${t.startsOn}) = 1 AND ${t.endsOn} = (${t.startsOn} + interval '1 year' - interval '1 day')::date`,
    ),
  ],
);
