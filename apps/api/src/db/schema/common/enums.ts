import { pgEnum } from 'drizzle-orm/pg-core';
export const institutionStatusEnum = pgEnum('institution_status', [
  'onboarding_pending',
  'active',
  'restricted',
  'suspended',
  'archived',
]);
export const ownerSeatStatusEnum = pgEnum('owner_seat_status', ['pending', 'active', 'vacated']);
export const totpFactorStatusEnum = pgEnum('totp_factor_status', ['pending', 'active', 'revoked']);
export const outboxStatusEnum = pgEnum('outbox_status', [
  'pending',
  'processing',
  'retry_scheduled',
  'provider_accepted',
  'delivered',
  'failed_terminal',
  'delivery_unknown',
]);
export const membershipStatusEnum = pgEnum('membership_status', [
  'invited',
  'active',
  'suspended',
  'revoked',
]);
export const platformRoleEnum = pgEnum('platform_role', [
  'platform_owner',
  'platform_administrator',
]);
export const schoolRoleEnum = pgEnum('school_role', [
  'school_owner',
  'principal',
  'school_administrator',
  'accountant',
  'teacher',
]);
export const academicSessionStatusEnum = pgEnum('academic_session_status', [
  'planned',
  'active',
  'completed',
  'archived',
]);
export const studentStatusEnum = pgEnum('student_status', [
  'active',
  'inactive',
  'withdrawn',
  'graduated',
]);
export const enrolmentStatusEnum = pgEnum('enrolment_status', [
  'active',
  'transferred',
  'withdrawn',
  'completed',
]);
export const attendanceSessionStatusEnum = pgEnum('attendance_session_status', [
  'draft',
  'submitted',
  'reopened',
  'cancelled',
]);
export const attendanceStatusEnum = pgEnum('attendance_status', [
  'present',
  'absent',
  'leave',
  'excused',
  'half_day',
]);
export const importBatchStatusEnum = pgEnum('import_batch_status', [
  'created',
  'uploaded',
  'validated',
  'review_required',
  'approved',
  'committing',
  'committed',
  'rejected',
  'cancelled',
  'commit_failed',
]);
export const feeRecordStatusEnum = pgEnum('fee_record_status', ['due', 'partially_paid', 'paid']);

export const financialEventTypeEnum = pgEnum('financial_event_type', [
  'charge_posted',
  'concession_posted',
  'payment_posted',
  'payment_allocation_posted',
  'allocation_reversed',
  'charge_adjustment',
  'payment_reversed',
  'refund_paid',
  'cheque_returned',
]);
export const financialLedgerDirectionEnum = pgEnum('financial_ledger_direction', [
  'debit',
  'credit',
]);
export const feePaymentStatusEnum = pgEnum('fee_payment_status', [
  'pending_verification',
  'posted',
  'reversed',
  'returned',
]);
export const refundStatusEnum = pgEnum('refund_status', [
  'requested',
  'approved',
  'paid',
  'rejected',
  'cancelled',
]);
export const receiptStatusEnum = pgEnum('receipt_status', ['issued', 'void']);
export const financialPeriodStatusEnum = pgEnum('financial_period_status', ['open', 'closed']);

export const feePlanVersionStatusEnum = pgEnum('fee_plan_version_status', [
  'draft',
  'active',
  'retired',
]);
