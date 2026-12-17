import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { feePayments } from '../src/db/schema/finance/fee-payments.js';
import { feeRecords } from '../src/db/schema/finance/fee-records.js';
import { feePlans } from '../src/db/schema/finance/fee-plans.js';
import { feePlanVersions } from '../src/db/schema/finance/fee-plan-versions.js';
import { feePlanItems } from '../src/db/schema/finance/fee-plan-items.js';
import { feeAssignments } from '../src/db/schema/finance/fee-assignments.js';
import { financialEvents } from '../src/db/schema/finance/financial-events.js';
import { financialLedgerEntries } from '../src/db/schema/finance/financial-ledger-entries.js';
import { paymentAllocations } from '../src/db/schema/finance/payment-allocations.js';
import { paymentAllocationReversals } from '../src/db/schema/finance/payment-allocation-reversals.js';
import { paymentRefunds } from '../src/db/schema/finance/payment-refunds.js';
import { paymentReceipts } from '../src/db/schema/finance/payment-receipts.js';
import { paymentReceiptVoids } from '../src/db/schema/finance/payment-receipt-voids.js';
import { receiptSequences } from '../src/db/schema/finance/receipt-sequences.js';

describe('finance integrity schema', () => {
  it('requires tenant-scoped, idempotent financial events with a period and reversal link', () => {
    const config = getTableConfig(financialEvents);
    const foreignKeys = config.foreignKeys.map((foreignKey) => foreignKey.getName());
    const indexes = config.indexes.map((index) => index.config.name);
    const checks = config.checks.map((check) => check.name);

    expect(foreignKeys).toContain('financial_event_period_tenant_fk');
    expect(foreignKeys).toContain('financial_event_student_tenant_fk');
    expect(foreignKeys).toContain('financial_event_reversal_tenant_fk');
    expect(indexes).toContain('financial_event_idempotency_unique');
    expect(checks).toContain('financial_event_amount_positive');
    expect(checks).toContain('financial_event_reversal_reference_check');
  });

  it('ties each posted charge and payment to one financial event', () => {
    const chargeIndexes = getTableConfig(feeRecords).indexes.map((index) => index.config.name);
    const paymentIndexes = getTableConfig(feePayments).indexes.map((index) => index.config.name);

    expect(chargeIndexes).toContain('fee_record_financial_event_unique');
    expect(paymentIndexes).toContain('fee_payment_financial_event_unique');
  });

  it('models tenant-scoped fee plans, versions, items and student assignments', () => {
    expect(getTableConfig(feePlans).indexes.map((index) => index.config.name)).toContain(
      'fee_plan_code_unique',
    );
    expect(getTableConfig(feePlanVersions).foreignKeys.map((fk) => fk.getName())).toContain(
      'fee_plan_version_plan_tenant_fk',
    );
    expect(getTableConfig(feePlanItems).foreignKeys.map((fk) => fk.getName())).toContain(
      'fee_plan_item_category_tenant_fk',
    );
    expect(getTableConfig(feeAssignments).foreignKeys.map((fk) => fk.getName())).toContain(
      'fee_assignment_plan_version_tenant_fk',
    );

    const feeRecordConfig = getTableConfig(feeRecords);
    expect(feeRecordConfig.foreignKeys.map((fk) => fk.getName())).toContain(
      'fee_record_assignment_tenant_fk',
    );
    expect(feeRecordConfig.foreignKeys.map((fk) => fk.getName())).toContain(
      'fee_record_plan_item_tenant_fk',
    );
    expect(feeRecordConfig.checks.map((check) => check.name)).toContain(
      'fee_record_plan_assignment_pair_check',
    );
    expect(feeRecordConfig.indexes.map((index) => index.config.name)).toContain(
      'fee_record_assignment_plan_item_unique',
    );
  });

  it('ties ledger entries and allocations to the same institution and student', () => {
    const ledgerForeignKeys = getTableConfig(financialLedgerEntries).foreignKeys.map((fk) =>
      fk.getName(),
    );
    const allocationForeignKeys = getTableConfig(paymentAllocations).foreignKeys.map((fk) =>
      fk.getName(),
    );
    const reversalForeignKeys = getTableConfig(paymentAllocationReversals).foreignKeys.map((fk) =>
      fk.getName(),
    );

    expect(ledgerForeignKeys).toContain('financial_ledger_event_student_tenant_fk');
    expect(allocationForeignKeys).toContain('payment_allocation_payment_student_tenant_fk');
    expect(allocationForeignKeys).toContain('payment_allocation_charge_student_tenant_fk');
    expect(allocationForeignKeys).toContain('payment_allocation_event_student_tenant_fk');
    expect(reversalForeignKeys).toContain('payment_allocation_reversal_allocation_tenant_fk');
  });

  it('separates refund approval/payment state and enforces a paid-event reference', () => {
    const checks = getTableConfig(paymentRefunds).checks.map((check) => check.name);
    expect(checks).toContain('payment_refund_amount_positive');
    expect(checks).toContain('payment_refund_paid_event_check');
    expect(checks).toContain('payment_refund_approval_check');
    expect(getTableConfig(feePayments).checks.map((check) => check.name)).toContain(
      'fee_payment_posted_event_check',
    );
  });

  it('keeps issued receipts and void history append-only with tenant-scoped numbering', () => {
    const receiptIndexes = getTableConfig(paymentReceipts).indexes.map(
      (index) => index.config.name,
    );
    const voidIndexes = getTableConfig(paymentReceiptVoids).indexes.map(
      (index) => index.config.name,
    );
    const sequenceIndexes = getTableConfig(receiptSequences).indexes.map(
      (index) => index.config.name,
    );

    expect(receiptIndexes).toContain('payment_receipt_number_unique');
    expect(voidIndexes).toContain('payment_receipt_void_once_unique');
    expect(sequenceIndexes).toContain('receipt_sequence_scope_unique');
  });

  it('allows concurrent financial events within an open period while blocking period closure', () => {
    const migration = readFileSync(
      new URL('../drizzle/0004_spicy_kylun.sql', import.meta.url),
      'utf8',
    );
    const guardStart = migration.indexOf(
      'CREATE OR REPLACE FUNCTION guard_financial_event_period_and_reversal()',
    );
    const guardEnd = migration.indexOf(
      'CREATE TRIGGER financial_event_period_and_reversal_guard',
      guardStart,
    );
    const guard = migration.slice(guardStart, guardEnd);

    expect(guard).toContain('AND id = NEW.financial_period_id\n    FOR SHARE;');
    expect(guard).not.toContain('AND id = NEW.financial_period_id\n    FOR UPDATE;');
  });

  it('prevents mutation of posted charges and requires a complete charge ledger effect', () => {
    const migration = readFileSync(
      new URL('../drizzle/0010_sweet_the_hand.sql', import.meta.url),
      'utf8',
    );

    expect(migration).toContain('fee_record_financial_event_unique');
    expect(migration).toContain('guard_financial_ledger_entry');
    expect(migration).toContain('guard_fee_record_posting');
    expect(migration).toContain('Posted fee charge details are immutable');
    expect(migration).toContain('Fee record requires a complete debit ledger effect');
  });

  it('prevents overlapping effective fee-plan versions', () => {
    const migration = readFileSync(
      new URL('../drizzle/0015_fee_plan_effective_range_guard.sql', import.meta.url),
      'utf8',
    );

    expect(migration).toContain('EXCLUDE USING gist');
    expect(migration).toContain('daterange("effective_from", "effective_to", \'[]\') WITH &&');
    expect(migration).toContain("WHERE (\"status\" IN ('active', 'retired'))");
  });

  it('freezes active fee-plan versions and validates generated student charges', () => {
    const migration = readFileSync(
      new URL('../drizzle/0013_fee_plan_guards.sql', import.meta.url),
      'utf8',
    );

    expect(migration).toContain('fee_plan_version_lifecycle_guard');
    expect(migration).toContain('fee_plan_item_lifecycle_guard');
    expect(migration).toContain('fee_assignment_insert_guard');
    expect(migration).toContain('fee_assignment_immutable_guard');
    expect(migration).toContain('fee_record_plan_item_guard');
    expect(migration).toContain('Generated fee charge must match its assigned fee plan item');
  });

  it('requires every financial event to have a matching source record and complete ledger effect', () => {
    const migration = readFileSync(
      new URL('../drizzle/0011_finance_integrity_guards.sql', import.meta.url),
      'utf8',
    );

    expect(migration).toContain('fee_payment_no_delete');
    expect(migration).toContain('ensure_financial_event_effect_link');
    expect(migration).toContain('DEFERRABLE INITIALLY DEFERRED');
    expect(migration).toContain('Financial event is missing its matching source record');
    expect(migration).toContain(
      'Financial event must have one complete, balanced student-ledger effect',
    );
  });
});
