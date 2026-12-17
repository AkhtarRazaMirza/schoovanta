import { foreignKey, pgTable, uniqueIndex, varchar } from 'drizzle-orm/pg-core';
import {
  idColumn,
  createdAtColumn,
  updatedAtColumn,
  institutionIdColumn,
} from '../common/columns.js';
import { institutions } from '../tenant/institutions.js';
export const guardianContacts = pgTable(
  'guardian_contacts',
  {
    id: idColumn(),
    institutionId: institutionIdColumn().notNull(),
    fullName: varchar('full_name', { length: 180 }).notNull(),
    phone: varchar('phone', { length: 32 }),
    email: varchar('email', { length: 254 }),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    foreignKey({
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
      name: 'guardian_contact_institution_fk',
    }),
    uniqueIndex('guardian_contact_tenant_id_unique').on(t.institutionId, t.id),
  ],
);
