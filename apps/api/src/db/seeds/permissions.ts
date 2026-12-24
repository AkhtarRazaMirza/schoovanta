import { inArray, sql } from 'drizzle-orm';
import { db, pool } from '../../config/db.js';
import {
  platformPermissions,
  platformRolePermissions,
  schoolPermissions,
  schoolRolePermissions,
} from '../schema.js';

type PlatformRole = 'platform_owner' | 'platform_administrator';
type SchoolRole = 'school_owner' | 'principal' | 'school_administrator' | 'accountant' | 'teacher';
type SchoolScope =
  'institution' | 'assigned_class' | 'financial' | 'own_record' | 'explicit_resource';
type PermissionDefinition = readonly [code: string, description: string, defaultScope: SchoolScope];

export const PLATFORM_PERMISSION_DEFINITIONS = [
  ['platform.ownership.transfer', 'Transfer platform ownership.'],
  ['platform.admin.create', 'Create a Platform Administrator after fresh MFA and confirmation.'],
  ['platform.admin.privileges.update', 'Change Platform Administrator privileges.'],
  ['platform.maintenance.read', 'View platform health and operational status.'],
  ['platform.maintenance.execute', 'Perform routine maintenance under approved procedures.'],
  ['platform.deploy.execute_approved', 'Execute an approved deployment or rollback.'],
  ['platform.backup.execute', 'Run backups and routine backup checks.'],
  ['platform.backup.policy.update', 'Change backup and retention policy.'],
  ['platform.backup.policy.request', 'Request a backup or retention policy change.'],
  ['platform.support.request', 'Request time-limited, resource-scoped support access.'],
  ['platform.support.approve', 'Approve or reject a support grant as Platform Owner.'],
  ['platform.support.access', 'Access only resources covered by a currently valid support grant.'],
  ['platform.support.revoke', 'Revoke a support grant within permitted authority.'],
  ['platform.support.history.read', 'Inspect support-access history.'],
  [
    'platform.support.sensitive_detail.read',
    'Inspect sensitive recovery and privilege-escalation detail.',
  ],
  ['platform.school.suspend', 'Temporarily suspend a school for a suspected incident.'],
  ['platform.school.restore', 'Restore an emergency-suspended school.'],
  ['platform.migration.approve', 'Approve a specific production database migration.'],
  [
    'platform.migration.execute_approved',
    'Execute a separately approved production database migration.',
  ],
  [
    'platform.infrastructure.destructive',
    'Perform destructive or permanent infrastructure changes.',
  ],
  [
    'platform.infrastructure.destructive.request',
    'Request a destructive or permanent infrastructure change.',
  ],
  [
    'platform.security_policy.update',
    'Change critical security, authentication or recovery policy.',
  ],
  [
    'platform.security_policy.request',
    'Request a critical security, authentication or recovery policy change.',
  ],
  [
    'platform.recovery.inspect_sensitive',
    'Inspect sensitive account-recovery and privilege-escalation records.',
  ],
  ['platform.incident.manage', 'Coordinate routine platform incident response.'],
  ['platform.audit.read', 'Read platform audit history.'],
] as const;

export const SCHOOL_PERMISSION_DEFINITIONS: PermissionDefinition[] = [
  ['institution.read', 'Read institution settings and profile.', 'institution'],
  ['institution.update', 'Update institution settings within delegated authority.', 'institution'],
  ['membership.read', 'Read institution memberships.', 'institution'],
  ['membership.invite', 'Invite institution users within delegated authority.', 'institution'],
  ['membership.revoke', 'Revoke institution memberships.', 'institution'],
  ['membership.status.manage', 'Suspend and reactivate institution memberships.', 'institution'],
  ['membership.role.assign', 'Assign school roles within delegated authority.', 'institution'],
  ['academic_session.read', 'Read academic sessions.', 'institution'],
  ['academic_session.manage', 'Manage academic sessions.', 'institution'],
  ['class_section.read', 'Read classes, sections and offerings.', 'institution'],
  ['class_section.manage', 'Manage classes, sections and offerings.', 'institution'],
  ['calendar.read', 'Read the school calendar.', 'institution'],
  ['calendar.manage', 'Manage the school calendar.', 'institution'],
  ['student.read', 'Read student records within institution scope.', 'institution'],
  [
    'student.read.assigned_class',
    'Read student records only in assigned classes and effective dates.',
    'assigned_class',
  ],
  [
    'student.read.financial',
    'Read only student details required for financial operations.',
    'financial',
  ],
  ['student.create', 'Create student records.', 'institution'],
  [
    'student.transfer.request',
    'Request a same-session section transfer for an assigned-class student.',
    'assigned_class',
  ],
  [
    'student.transfer.decide',
    'Approve or reject a same-session section transfer as Principal.',
    'institution',
  ],
  ['student.update', 'Update student records.', 'institution'],
  ['student.archive', 'Archive student records under school policy.', 'institution'],
  [
    'student.export',
    'Export student records within explicitly authorized scope.',
    'explicit_resource',
  ],
  ['guardian.read', 'Read guardian contact records.', 'explicit_resource'],
  ['guardian.create', 'Create guardian contact records.', 'institution'],
  [
    'guardian.update',
    'Update guardian contact records and verify guardian relationships.',
    'institution',
  ],
  ['staff.read', 'Read staff records.', 'institution'],
  ['staff.create', 'Create staff records.', 'institution'],
  ['staff.update', 'Update staff records.', 'institution'],
  ['staff.archive', 'Archive staff records.', 'institution'],
  ['teacher_assignment.read', 'Read teacher class and section assignments.', 'institution'],
  [
    'teacher_assignment.manage',
    'Create and end teacher class and section assignments.',
    'institution',
  ],
  ['staff.profile.read.own', 'Read the signed-in teacher own profile.', 'own_record'],
  ['staff.profile.update.own', 'Update the signed-in teacher own profile.', 'own_record'],
  ['fee_plan.read', 'Read fee plans and categories.', 'financial'],
  ['fee_plan.manage', 'Manage fee plans and categories.', 'financial'],
  ['fee_plan.approve', 'Approve fee-plan changes within school authority.', 'financial'],
  ['fee_charge.post', 'Post a student fee charge.', 'financial'],
  ['fee_ledger.read', 'Read the school fee ledger.', 'financial'],
  [
    'fee_ledger.read.limited',
    'Read limited fee information permitted by school policy.',
    'financial',
  ],
  [
    'payment.record',
    'Record a confirmed manual payment received directly by the school.',
    'financial',
  ],
  ['payment.reverse.request', 'Request a payment reversal or financial correction.', 'financial'],
  [
    'payment.reconcile',
    'Compare recorded daily payments against external settlement statements.',
    'financial',
  ],
  [
    'payment.reconcile.review',
    'Review and resolve daily payment reconciliation variances.',
    'financial',
  ],
  ['refund.request', 'Request a refund.', 'financial'],
  ['refund.approve', 'Approve a refund under school policy.', 'financial'],
  ['refund.mark_paid.approved', 'Mark a separately approved refund as paid.', 'financial'],
  ['receipt.issue', 'Issue a receipt for a confirmed payment.', 'financial'],
  ['receipt.void.request', 'Request receipt voiding under school policy.', 'financial'],
  ['attendance.read', 'Read attendance within institution scope.', 'institution'],
  ['attendance.read.limited', 'Read limited attendance information.', 'explicit_resource'],
  [
    'attendance.read.assigned_class',
    'Read attendance only for assigned classes and effective dates.',
    'assigned_class',
  ],
  ['attendance.mark.school', 'Mark attendance within school authority.', 'institution'],
  [
    'attendance.mark.assigned_class',
    'Mark attendance only for assigned classes and effective dates.',
    'assigned_class',
  ],
  [
    'attendance.submit.school',
    'Submit an attendance session within school authority.',
    'institution',
  ],
  [
    'attendance.submit.assigned_class',
    'Submit attendance only for assigned classes and effective dates.',
    'assigned_class',
  ],
  [
    'attendance.correct.school',
    'Correct attendance within Principal authority and configured transitions.',
    'institution',
  ],
  [
    'attendance.correct.assigned_class',
    'Correct attendance only in assigned classes and configured transitions.',
    'assigned_class',
  ],
  [
    'attendance.reopen',
    'Reopen a submitted attendance session with a mandatory reason and audit event.',
    'institution',
  ],
  ['report.student.read', 'Read student reports within institution scope.', 'institution'],
  [
    'report.student.read.assigned_class',
    'Read student reports only for assigned classes.',
    'assigned_class',
  ],
  ['report.attendance.read', 'Read attendance reports within institution scope.', 'institution'],
  [
    'report.attendance.read.assigned_class',
    'Read attendance reports only for assigned classes.',
    'assigned_class',
  ],
  ['report.finance.read', 'Read financial reports within the institution.', 'financial'],
  [
    'report.export',
    'Export only reports and resources explicitly authorized to the caller.',
    'explicit_resource',
  ],
  ['report.export.financial', 'Export financial reports within the institution.', 'financial'],
  ['audit.read', 'Read audit history within school authority.', 'institution'],
  ['audit.read.financial', 'Read financial audit events only.', 'financial'],
  ['audit.read.own', 'Read audit events relevant to the signed-in user own actions.', 'own_record'],
  [
    'data.export.school',
    'Export school data within explicitly authorized school scope.',
    'explicit_resource',
  ],
  ['data.export.financial', 'Export financial data only within the institution.', 'financial'],
];

export const PLATFORM_ROLE_PERMISSION_CODES: Record<PlatformRole, readonly string[]> = {
  platform_owner: PLATFORM_PERMISSION_DEFINITIONS.map(([code]) => code),
  platform_administrator: [
    'platform.maintenance.read',
    'platform.maintenance.execute',
    'platform.deploy.execute_approved',
    'platform.backup.execute',
    'platform.backup.policy.request',
    'platform.support.request',
    'platform.support.access',
    'platform.support.revoke',
    'platform.support.history.read',
    'platform.school.suspend',
    'platform.migration.execute_approved',
    'platform.infrastructure.destructive.request',
    'platform.security_policy.request',
    'platform.incident.manage',
    'platform.audit.read',
  ],
};

export const SCHOOL_ROLE_PERMISSION_CODES: Record<SchoolRole, readonly string[]> = {
  school_owner: [
    'institution.read',
    'institution.update',
    'membership.read',
    'membership.invite',
    'membership.revoke',
    'membership.status.manage',
    'membership.role.assign',
    'academic_session.read',
    'academic_session.manage',
    'class_section.read',
    'class_section.manage',
    'calendar.read',
    'calendar.manage',
    'student.read',
    'student.create',
    'student.update',
    'student.archive',
    'student.export',
    'guardian.read',
    'guardian.create',
    'guardian.update',
    'staff.read',
    'staff.create',
    'staff.update',
    'staff.archive',
    'teacher_assignment.read',
    'teacher_assignment.manage',
    'fee_plan.read',
    'fee_plan.manage',
    'fee_plan.approve',
    'fee_charge.post',
    'fee_ledger.read',
    'payment.record',
    'payment.reconcile',
    'payment.reconcile.review',
    'payment.reverse.request',
    'refund.request',
    'refund.approve',
    'refund.mark_paid.approved',
    'receipt.issue',
    'receipt.void.request',
    'attendance.read',
    'report.student.read',
    'report.attendance.read',
    'report.finance.read',
    'report.export',
    'audit.read',
    'data.export.school',
  ],
  principal: [
    'institution.read',
    'institution.update',
    'membership.read',
    'membership.invite',
    'academic_session.read',
    'academic_session.manage',
    'class_section.read',
    'class_section.manage',
    'calendar.read',
    'calendar.manage',
    'student.read',
    'student.create',
    'student.transfer.decide',
    'student.update',
    'student.archive',
    'student.export',
    'guardian.read',
    'guardian.create',
    'guardian.update',
    'staff.read',
    'staff.create',
    'staff.update',
    'staff.archive',
    'teacher_assignment.read',
    'teacher_assignment.manage',
    'fee_plan.read',
    'fee_plan.approve',
    'fee_ledger.read.limited',
    'payment.reconcile',
    'payment.reconcile.review',
    'payment.reverse.request',
    'refund.request',
    'refund.approve',
    'refund.mark_paid.approved',
    'receipt.void.request',
    'attendance.read',
    'attendance.mark.school',
    'attendance.submit.school',
    'attendance.correct.school',
    'attendance.reopen',
    'report.student.read',
    'report.attendance.read',
    'report.finance.read',
    'report.export',
    'audit.read',
    'data.export.school',
  ],
  school_administrator: [
    'institution.read',
    'institution.update',
    'academic_session.read',
    'academic_session.manage',
    'class_section.read',
    'class_section.manage',
    'calendar.read',
    'calendar.manage',
    'student.read',
    'student.create',
    'student.update',
    'student.archive',
    'guardian.read',
    'guardian.create',
    'guardian.update',
    'staff.read',
    'staff.create',
    'staff.update',
    'staff.archive',
    'teacher_assignment.read',
    'teacher_assignment.manage',
    'fee_plan.read',
    'fee_ledger.read.limited',
    'payment.reverse.request',
    'refund.request',
    'receipt.void.request',
    'attendance.read.limited',
    'report.student.read',
    'report.attendance.read',
    'report.export',
    'audit.read',
  ],
  accountant: [
    'academic_session.read',
    'student.read.financial',
    'fee_plan.read',
    'fee_plan.manage',
    'fee_charge.post',
    'fee_ledger.read',
    'payment.record',
    'payment.reconcile',
    'payment.reverse.request',
    'refund.request',
    'refund.mark_paid.approved',
    'receipt.issue',
    'receipt.void.request',
    'attendance.read.limited',
    'report.finance.read',
    'report.export.financial',
    'audit.read.financial',
    'data.export.financial',
  ],
  teacher: [
    'student.read.assigned_class',
    'student.transfer.request',
    'staff.profile.read.own',
    'staff.profile.update.own',
    'academic_session.read',
    'class_section.read',
    'attendance.read.assigned_class',
    'attendance.mark.assigned_class',
    'attendance.submit.assigned_class',
    'attendance.correct.assigned_class',
    'report.student.read.assigned_class',
    'report.attendance.read.assigned_class',
    'audit.read.own',
  ],
};

export async function seedPermissions() {
  await db.transaction(async (tx) => {
    await tx
      .insert(platformPermissions)
      .values(PLATFORM_PERMISSION_DEFINITIONS.map(([code, description]) => ({ code, description })))
      .onConflictDoUpdate({
        target: platformPermissions.code,
        set: { description: sql`excluded.description` },
      });
    await tx
      .insert(schoolPermissions)
      .values(
        SCHOOL_PERMISSION_DEFINITIONS.map(([code, description, defaultScope]) => ({
          code,
          description,
          defaultScope,
        })),
      )
      .onConflictDoUpdate({
        target: schoolPermissions.code,
        set: { description: sql`excluded.description`, defaultScope: sql`excluded.default_scope` },
      });

    const platformRows = await tx
      .select({ id: platformPermissions.id, code: platformPermissions.code })
      .from(platformPermissions)
      .where(
        inArray(
          platformPermissions.code,
          PLATFORM_PERMISSION_DEFINITIONS.map(([code]) => code),
        ),
      );
    const schoolRows = await tx
      .select({ id: schoolPermissions.id, code: schoolPermissions.code })
      .from(schoolPermissions)
      .where(
        inArray(
          schoolPermissions.code,
          SCHOOL_PERMISSION_DEFINITIONS.map(([code]) => code),
        ),
      );
    const platformIds = new Map(platformRows.map(({ id, code }) => [code, id]));
    const schoolIds = new Map(schoolRows.map(({ id, code }) => [code, id]));
    const platformAssignments = Object.entries(PLATFORM_ROLE_PERMISSION_CODES).flatMap(
      ([role, codes]) =>
        codes.map((code) => ({ role: role as PlatformRole, permissionId: platformIds.get(code)! })),
    );
    const schoolAssignments = Object.entries(SCHOOL_ROLE_PERMISSION_CODES).flatMap(
      ([role, codes]) =>
        codes.map((code) => ({ role: role as SchoolRole, permissionId: schoolIds.get(code)! })),
    );
    if (
      platformAssignments.some(({ permissionId }) => !permissionId) ||
      schoolAssignments.some(({ permissionId }) => !permissionId)
    ) {
      throw new Error('Permission seed references a missing permission code.');
    }
    await tx
      .delete(platformRolePermissions)
      .where(
        inArray(
          platformRolePermissions.role,
          Object.keys(PLATFORM_ROLE_PERMISSION_CODES) as PlatformRole[],
        ),
      );
    await tx
      .delete(schoolRolePermissions)
      .where(
        inArray(
          schoolRolePermissions.role,
          Object.keys(SCHOOL_ROLE_PERMISSION_CODES) as SchoolRole[],
        ),
      );
    await tx.insert(platformRolePermissions).values(platformAssignments);
    await tx.insert(schoolRolePermissions).values(schoolAssignments);
  });
}

if (process.argv[1]?.endsWith('/permissions.js') || process.argv[1]?.endsWith('/permissions.ts')) {
  seedPermissions()
    .then(async () => {
      process.stdout.write('Permission catalog and role mappings seeded successfully.\n');
      await pool.end();
    })
    .catch(async (error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
      await pool.end();
      process.exitCode = 1;
    });
}
