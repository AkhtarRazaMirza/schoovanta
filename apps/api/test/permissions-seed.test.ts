import { describe, expect, it } from 'vitest';
import {
  PLATFORM_PERMISSION_DEFINITIONS,
  PLATFORM_ROLE_PERMISSION_CODES,
  SCHOOL_PERMISSION_DEFINITIONS,
  SCHOOL_ROLE_PERMISSION_CODES,
} from '../src/db/seeds/permissions.js';

describe('permission seed baseline', () => {
  const platformCatalog = new Set<string>(PLATFORM_PERMISSION_DEFINITIONS.map(([code]) => code));
  const schoolCatalog = new Set<string>(SCHOOL_PERMISSION_DEFINITIONS.map(([code]) => code));

  it('maps every platform role permission to a registered permission code', () => {
    for (const codes of Object.values(PLATFORM_ROLE_PERMISSION_CODES)) {
      expect(codes.every((code) => platformCatalog.has(code))).toBe(true);
      expect(new Set(codes).size).toBe(codes.length);
    }
  });

  it('maps every school role permission to a registered permission code', () => {
    for (const codes of Object.values(SCHOOL_ROLE_PERMISSION_CODES)) {
      expect(codes.every((code) => schoolCatalog.has(code))).toBe(true);
      expect(new Set(codes).size).toBe(codes.length);
    }
  });

  it('keeps Platform Administrator privileges below reserved Owner authority', () => {
    const administrator = new Set(PLATFORM_ROLE_PERMISSION_CODES.platform_administrator);
    const ownerOnly = [
      'platform.ownership.transfer',
      'platform.admin.create',
      'platform.admin.privileges.update',
      'platform.backup.policy.update',
      'platform.support.approve',
      'platform.support.sensitive_detail.read',
      'platform.school.restore',
      'platform.migration.approve',
      'platform.infrastructure.destructive',
      'platform.security_policy.update',
      'platform.recovery.inspect_sensitive',
    ];
    expect(ownerOnly.every((code) => !administrator.has(code))).toBe(true);
    expect(PLATFORM_ROLE_PERMISSION_CODES.platform_owner).toEqual([...platformCatalog]);
  });

  it('grants transfer requests only to Teachers and transfer decisions only to the Principal', () => {
    expect(SCHOOL_ROLE_PERMISSION_CODES.teacher).toContain('student.transfer.request');
    expect(SCHOOL_ROLE_PERMISSION_CODES.principal).toContain('student.transfer.decide');
    for (const role of [
      'school_owner',
      'principal',
      'school_administrator',
      'accountant',
      'teacher',
    ] as const) {
      if (role !== 'principal') {
        expect(SCHOOL_ROLE_PERMISSION_CODES[role]).not.toContain('student.transfer.decide');
      }
    }
    for (const role of [
      'school_owner',
      'principal',
      'school_administrator',
      'accountant',
    ] as const) {
      expect(SCHOOL_ROLE_PERMISSION_CODES[role]).not.toContain('student.transfer.request');
    }
  });

  it('keeps attendance reopening exclusive to Principal and excludes School Owner edits', () => {
    expect(SCHOOL_ROLE_PERMISSION_CODES.principal).toContain('attendance.reopen');
    expect(SCHOOL_ROLE_PERMISSION_CODES.school_owner).not.toContain('attendance.reopen');
    expect(SCHOOL_ROLE_PERMISSION_CODES.school_owner).not.toContain('attendance.mark.school');
    expect(SCHOOL_ROLE_PERMISSION_CODES.school_administrator).not.toContain(
      'attendance.mark.school',
    );
    expect(SCHOOL_ROLE_PERMISSION_CODES.teacher).not.toContain('attendance.reopen');
  });

  it('keeps unresolved payment and guardian visibility decisions denied by default', () => {
    expect(SCHOOL_ROLE_PERMISSION_CODES.principal).not.toContain('payment.record');
    expect(SCHOOL_ROLE_PERMISSION_CODES.school_administrator).not.toContain('payment.record');
    expect(SCHOOL_ROLE_PERMISSION_CODES.teacher).not.toContain('guardian.read');
  });

  it('keeps accountant access financial and does not grant general staff or guardian access', () => {
    expect(SCHOOL_ROLE_PERMISSION_CODES.accountant).toContain('student.read.financial');
    expect(SCHOOL_ROLE_PERMISSION_CODES.accountant).toContain('report.finance.read');
    expect(SCHOOL_ROLE_PERMISSION_CODES.accountant).not.toContain('student.read');
    expect(SCHOOL_ROLE_PERMISSION_CODES.accountant).not.toContain('staff.read');
    expect(SCHOOL_ROLE_PERMISSION_CODES.accountant).not.toContain('guardian.read');
  });
});
