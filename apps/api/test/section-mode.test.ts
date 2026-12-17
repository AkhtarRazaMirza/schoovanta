import { describe, expect, it } from 'vitest';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { attendanceSessions } from '../src/db/schema/attendance/attendance-sessions.js';
import { classOfferings } from '../src/db/schema/school/class-offerings.js';
import { sectionOfferings } from '../src/db/schema/school/section-offerings.js';
import { studentPlacements } from '../src/db/schema/people/student-placements.js';
import { teacherAssignments } from '../src/db/schema/people/teacher-assignments.js';

const modeTables = [
  {
    table: studentPlacements,
    check: 'student_placement_section_mode_check',
    fk: 'student_placement_section_mode_fk',
  },
  {
    table: teacherAssignments,
    check: 'teacher_assignment_section_mode_check',
    fk: 'teacher_assignment_section_mode_fk',
  },
  {
    table: attendanceSessions,
    check: 'attendance_session_section_mode_check',
    fk: 'attendance_session_section_mode_fk',
  },
] as const;

describe('sectioned and unsectioned class/session schema', () => {
  it('requires each section-dependent row to match its section reference nullability', () => {
    for (const item of modeTables) {
      const config = getTableConfig(item.table);
      expect(config.checks.some((constraint) => constraint.name === item.check)).toBe(true);
      expect(config.foreignKeys.some((foreignKey) => foreignKey.getName() === item.fk)).toBe(true);
    }
  });

  it('references the authoritative class-offering section mode', () => {
    const parent = getTableConfig(classOfferings);
    const uniqueModeKey = parent.indexes.find(
      (index) => index.config.name === 'class_offering_tenant_id_section_mode_unique',
    );

    expect(uniqueModeKey?.config.unique).toBe(true);
    expect(
      uniqueModeKey?.config.columns.map((column) => ('name' in column ? column.name : undefined)),
    ).toEqual(['institution_id', 'id', 'sections_enabled']);

    for (const item of modeTables) {
      const modeForeignKey = getTableConfig(item.table).foreignKeys.find(
        (foreignKey) => foreignKey.getName() === item.fk,
      );
      expect(modeForeignKey?.reference().foreignColumns.map((column) => column.name)).toEqual([
        'institution_id',
        'id',
        'sections_enabled',
      ]);
    }
  });

  it('allows section offerings only for section-enabled class offerings', () => {
    const config = getTableConfig(sectionOfferings);
    expect(
      config.checks.some(
        (constraint) => constraint.name === 'section_offering_requires_sections_enabled',
      ),
    ).toBe(true);
    expect(
      config.foreignKeys.some(
        (foreignKey) => foreignKey.getName() === 'section_offering_section_mode_fk',
      ),
    ).toBe(true);
  });
});
