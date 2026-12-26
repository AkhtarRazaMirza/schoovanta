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

  it('exposes only the Platform Owner as an active platform role', () => {
    expect(Object.keys(PLATFORM_ROLE_PERMISSION_CODES)).toEqual(['platform_owner']);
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
    expect(SCHOOL_ROLE_PERMISSION_CODES.accountant).toContain('fee_ledger.read');
    expect(SCHOOL_ROLE_PERMISSION_CODES.accountant).not.toContain('student.read');
    expect(SCHOOL_ROLE_PERMISSION_CODES.accountant).not.toContain('staff.read');
    expect(SCHOOL_ROLE_PERMISSION_CODES.accountant).not.toContain('guardian.read');
  });

  it('grants student.import and student.import.approve only to authorized leadership/admin roles', () => {
    expect(schoolCatalog.has('student.import')).toBe(true);
    expect(schoolCatalog.has('student.import.approve')).toBe(true);
    expect(SCHOOL_ROLE_PERMISSION_CODES.school_owner).toContain('student.import');
    expect(SCHOOL_ROLE_PERMISSION_CODES.school_owner).toContain('student.import.approve');
    expect(SCHOOL_ROLE_PERMISSION_CODES.principal).toContain('student.import');
    expect(SCHOOL_ROLE_PERMISSION_CODES.principal).toContain('student.import.approve');
    expect(SCHOOL_ROLE_PERMISSION_CODES.school_administrator).toContain('student.import');
    expect(SCHOOL_ROLE_PERMISSION_CODES.school_administrator).not.toContain(
      'student.import.approve',
    );
    for (const role of ['accountant', 'teacher'] as const) {
      expect(SCHOOL_ROLE_PERMISSION_CODES[role]).not.toContain('student.import');
      expect(SCHOOL_ROLE_PERMISSION_CODES[role]).not.toContain('student.import.approve');
    }
  });

  it('keeps Principal and School Administrator fee visibility read-only', () => {
    for (const role of ['principal', 'school_administrator'] as const) {
      expect(SCHOOL_ROLE_PERMISSION_CODES[role]).toContain('fee_ledger.read.limited');
      expect(SCHOOL_ROLE_PERMISSION_CODES[role]).not.toContain('fee_charge.post');
      expect(SCHOOL_ROLE_PERMISSION_CODES[role]).not.toContain('payment.record');
    }
    expect(SCHOOL_ROLE_PERMISSION_CODES.teacher).not.toContain('fee_ledger.read');
    expect(SCHOOL_ROLE_PERMISSION_CODES.teacher).not.toContain('fee_ledger.read.limited');
  });

  it('separates monthly attendance report access from limited session-summary access', () => {
    for (const role of ['school_owner', 'principal', 'school_administrator'] as const) {
      expect(SCHOOL_ROLE_PERMISSION_CODES[role]).toContain('report.attendance.read');
    }
    expect(SCHOOL_ROLE_PERMISSION_CODES.teacher).toContain('report.attendance.read.assigned_class');
    expect(SCHOOL_ROLE_PERMISSION_CODES.accountant).not.toContain('report.attendance.read');
    expect(SCHOOL_ROLE_PERMISSION_CODES.accountant).not.toContain(
      'report.attendance.read.assigned_class',
    );
  });

  it('does not seed post-V1 finance or general-export privileges to school roles', () => {
    const postV1Permissions = [
      'fee_plan.approve',
      'payment.reconcile',
      'payment.reconcile.review',
      'payment.reverse.request',
      'refund.request',
      'refund.approve',
      'refund.mark_paid.approved',
      'receipt.issue',
      'receipt.void.request',
      'report.finance.read',
      'report.export',
      'report.export.financial',
      'student.export',
      'data.export.school',
      'data.export.financial',
      'audit.read.financial',
    ];
    for (const role of Object.keys(SCHOOL_ROLE_PERMISSION_CODES) as Array<
      keyof typeof SCHOOL_ROLE_PERMISSION_CODES
    >) {
      for (const permission of postV1Permissions) {
        expect(SCHOOL_ROLE_PERMISSION_CODES[role]).not.toContain(permission);
      }
    }
  });
});
