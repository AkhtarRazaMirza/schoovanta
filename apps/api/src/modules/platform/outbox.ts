import { and, eq, gte, isNotNull, isNull, sql } from 'drizzle-orm';
import { db } from '../../config/db.js';
import { env } from '../../config/env.js';
import { emailDeliveryOutbox, securityNotificationOutbox } from '../../db/schema.js';
import { decryptWithKeyRing } from './crypto.js';

export const OUTBOX_LEASE_MS = 2 * 60 * 1000;
export const RESEND_IDEMPOTENCY_WINDOW_MS = 24 * 60 * 60 * 1000;
// DEC-054 / DEC-055: 5 total automatic attempts = 1 initial + 4 retries at 1m, 5m, 15m, 60m.
export const MAX_AUTO_DELIVERY_ATTEMPTS = 5;
export const AUTO_RETRY_DELAYS_MS = [
  1 * 60 * 1000,
  5 * 60 * 1000,
  15 * 60 * 1000,
  60 * 60 * 1000,
] as const;

export type EmailSendResult =
  | { status: 'provider_accepted'; messageId: string }
  | { status: 'transient_error'; errorCode: string }
  | { status: 'permanent_error'; errorCode: string };

export type OutboxEmailSender = (input: {
  to: string;
  subject: string;
  html: string;
  text: string;
  idempotencyKey: string;
}) => Promise<EmailSendResult>;

export const resendOutboxSender: OutboxEmailSender = async ({
  to,
  subject,
  html,
  text,
  idempotencyKey,
}) => {
  const resendApiKey = process.env.RESEND_API_KEY;
  const emailFrom = process.env.EMAIL_FROM;
  if (!resendApiKey || !emailFrom) {
    if (env.NODE_ENV === 'development') {
      return { status: 'provider_accepted', messageId: `dev-${idempotencyKey}` };
    }
    return { status: 'transient_error', errorCode: 'RESEND_NOT_CONFIGURED' };
  }

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify({ from: emailFrom, to: [to], subject, html, text }),
    });

    if (response.ok) {
      const body = (await response.json()) as { id?: string };
      return { status: 'provider_accepted', messageId: body.id ?? `resend-${idempotencyKey}` };
    }
    if (response.status === 429 || response.status >= 500) {
      return { status: 'transient_error', errorCode: `HTTP_${response.status}` };
    }
    return { status: 'permanent_error', errorCode: `HTTP_${response.status}` };
  } catch {
    return { status: 'transient_error', errorCode: 'NETWORK_ERROR' };
  }
};

export async function claimEmailOutboxBatch(workerId: string, limit = 10, now = new Date()) {
  const leaseUntil = new Date(now.getTime() + OUTBOX_LEASE_MS);
  const result = await db.execute(sql`
    UPDATE email_delivery_outbox
    SET
      status = 'processing',
      locked_by = ${workerId},
      lease_generation = lease_generation + 1,
      lease_expires_at = ${leaseUntil},
      claim_count = claim_count + 1,
      updated_at = ${now}
    WHERE id IN (
      SELECT id
      FROM email_delivery_outbox
      WHERE (
        (status = 'pending' AND next_attempt_at <= ${now})
        OR (status = 'retry_scheduled' AND next_attempt_at <= ${now})
        OR (status = 'processing' AND lease_expires_at < ${now})
      )
      ORDER BY next_attempt_at ASC
      FOR UPDATE SKIP LOCKED
      LIMIT ${limit}
    )
    RETURNING
      id,
      invitation_id AS "invitationId",
      recipient_email AS "recipientEmail",
      encrypted_payload AS "encryptedPayload",
      key_version AS "keyVersion",
      iv,
      auth_tag AS "authTag",
      provider_idempotency_key AS "providerIdempotencyKey",
      provider_message_id AS "providerMessageId",
      provider_attempt_count AS "providerAttemptCount",
      lease_generation AS "leaseGeneration",
      first_dispatched_at AS "firstDispatchedAt"
  `);
  return result.rows as Array<{
    id: string;
    invitationId: string;
    recipientEmail: string;
    encryptedPayload: string | null;
    keyVersion: string | null;
    iv: string | null;
    authTag: string | null;
    providerIdempotencyKey: string;
    providerMessageId: string | null;
    providerAttemptCount: number;
    leaseGeneration: number | string;
    firstDispatchedAt: Date | string | null;
  }>;
}

export async function processEmailOutboxBatch(
  workerId: string,
  sender: OutboxEmailSender = resendOutboxSender,
  now = new Date(),
): Promise<number> {
  const claimed = await claimEmailOutboxBatch(workerId, 10, now);
  let processed = 0;

  for (const row of claimed) {
    const generation = Number(row.leaseGeneration);
    const firstDispatchedMs = row.firstDispatchedAt
      ? new Date(row.firstDispatchedAt).getTime()
      : null;

    if (
      firstDispatchedMs !== null &&
      row.providerMessageId === null &&
      now.getTime() - firstDispatchedMs >= RESEND_IDEMPOTENCY_WINDOW_MS
    ) {
      await db
        .update(emailDeliveryOutbox)
        .set({ status: 'delivery_unknown', updatedAt: now })
        .where(
          and(
            eq(emailDeliveryOutbox.id, row.id),
            eq(emailDeliveryOutbox.status, 'processing'),
            eq(emailDeliveryOutbox.lockedBy, workerId),
            eq(emailDeliveryOutbox.leaseGeneration, generation),
            gte(emailDeliveryOutbox.leaseExpiresAt, now),
          ),
        );
      processed += 1;
      continue;
    }

    if (!row.encryptedPayload || !row.keyVersion || !row.iv || !row.authTag) {
      await db
        .update(emailDeliveryOutbox)
        .set({ status: 'failed_terminal', lastErrorCode: 'PAYLOAD_MISSING', updatedAt: now })
        .where(
          and(
            eq(emailDeliveryOutbox.id, row.id),
            eq(emailDeliveryOutbox.status, 'processing'),
            eq(emailDeliveryOutbox.lockedBy, workerId),
            eq(emailDeliveryOutbox.leaseGeneration, generation),
            gte(emailDeliveryOutbox.leaseExpiresAt, now),
          ),
        );
      processed += 1;
      continue;
    }

    const [initiated] = await db
      .update(emailDeliveryOutbox)
      .set({
        firstDispatchedAt: sql`COALESCE(${emailDeliveryOutbox.firstDispatchedAt}, ${now})`,
        lastDispatchedAt: now,
        providerAttemptCount: sql`${emailDeliveryOutbox.providerAttemptCount} + 1`,
        updatedAt: now,
      })
      .where(
        and(
          eq(emailDeliveryOutbox.id, row.id),
          eq(emailDeliveryOutbox.status, 'processing'),
          eq(emailDeliveryOutbox.lockedBy, workerId),
          eq(emailDeliveryOutbox.leaseGeneration, generation),
          gte(emailDeliveryOutbox.leaseExpiresAt, now),
        ),
      )
      .returning({ providerAttemptCount: emailDeliveryOutbox.providerAttemptCount });

    if (!initiated) continue;

    const payloadJson = decryptWithKeyRing(
      {
        keyVersion: row.keyVersion,
        ciphertext: row.encryptedPayload,
        iv: row.iv,
        authTag: row.authTag,
      },
      `outbox:${row.invitationId}`,
      'OUTBOX_ENCRYPTION_KEYS_JSON',
    );
    const payload = JSON.parse(payloadJson) as { inviteUrl: string; institutionName: string };

    const sendResult = await sender({
      to: row.recipientEmail,
      subject: `You are invited to ${payload.institutionName} on Schoovanta`,
      html: `<p>You have been invited as a School Owner for ${payload.institutionName}.</p><p><a href="${payload.inviteUrl}">Accept invitation</a></p>`,
      text: `You have been invited as a School Owner for ${payload.institutionName}. Accept invitation: ${payload.inviteUrl}`,
      idempotencyKey: row.providerIdempotencyKey,
    });

    const completionNow = new Date();
    if (sendResult.status === 'provider_accepted') {
      await db
        .update(emailDeliveryOutbox)
        .set({
          status: 'provider_accepted',
          providerMessageId: sendResult.messageId,
          providerAcceptedAt: completionNow,
          encryptedPayload: null,
          iv: null,
          authTag: null,
          updatedAt: completionNow,
        })
        .where(
          and(
            eq(emailDeliveryOutbox.id, row.id),
            eq(emailDeliveryOutbox.status, 'processing'),
            eq(emailDeliveryOutbox.lockedBy, workerId),
            eq(emailDeliveryOutbox.leaseGeneration, generation),
            gte(emailDeliveryOutbox.leaseExpiresAt, completionNow),
          ),
        );
    } else if (
      sendResult.status === 'permanent_error' ||
      initiated.providerAttemptCount >= MAX_AUTO_DELIVERY_ATTEMPTS
    ) {
      await db
        .update(emailDeliveryOutbox)
        .set({
          status: 'failed_terminal',
          lastErrorCode: sendResult.errorCode,
          encryptedPayload: null,
          iv: null,
          authTag: null,
          updatedAt: completionNow,
        })
        .where(
          and(
            eq(emailDeliveryOutbox.id, row.id),
            eq(emailDeliveryOutbox.status, 'processing'),
            eq(emailDeliveryOutbox.lockedBy, workerId),
            eq(emailDeliveryOutbox.leaseGeneration, generation),
            gte(emailDeliveryOutbox.leaseExpiresAt, completionNow),
          ),
        );
    } else {
      const delay = AUTO_RETRY_DELAYS_MS[Math.min(initiated.providerAttemptCount - 1, 3)]!;
      await db
        .update(emailDeliveryOutbox)
        .set({
          status: 'retry_scheduled',
          lastErrorCode: sendResult.errorCode,
          nextAttemptAt: new Date(completionNow.getTime() + delay),
          updatedAt: completionNow,
        })
        .where(
          and(
            eq(emailDeliveryOutbox.id, row.id),
            eq(emailDeliveryOutbox.status, 'processing'),
            eq(emailDeliveryOutbox.lockedBy, workerId),
            eq(emailDeliveryOutbox.leaseGeneration, generation),
            gte(emailDeliveryOutbox.leaseExpiresAt, completionNow),
          ),
        );
    }
    processed += 1;
  }

  return processed;
}

export async function claimSecurityOutboxBatch(workerId: string, limit = 10, now = new Date()) {
  const leaseUntil = new Date(now.getTime() + OUTBOX_LEASE_MS);
  const result = await db.execute(sql`
    UPDATE security_notification_outbox
    SET
      status = 'processing',
      locked_by = ${workerId},
      lease_generation = lease_generation + 1,
      lease_expires_at = ${leaseUntil},
      claim_count = claim_count + 1,
      updated_at = ${now}
    WHERE id IN (
      SELECT id
      FROM security_notification_outbox
      WHERE (
        (status = 'pending' AND next_attempt_at <= ${now})
        OR (status = 'retry_scheduled' AND next_attempt_at <= ${now})
        OR (status = 'processing' AND lease_expires_at < ${now})
      )
      ORDER BY next_attempt_at ASC
      FOR UPDATE SKIP LOCKED
      LIMIT ${limit}
    )
    RETURNING
      id,
      user_id AS "userId",
      event_type AS "eventType",
      recipient_email AS "recipientEmail",
      provider_idempotency_key AS "providerIdempotencyKey",
      provider_message_id AS "providerMessageId",
      provider_attempt_count AS "providerAttemptCount",
      manual_retry_count AS "manualRetryCount",
      lease_generation AS "leaseGeneration",
      first_dispatched_at AS "firstDispatchedAt"
  `);
  return result.rows as Array<{
    id: string;
    userId: string;
    eventType: string;
    recipientEmail: string;
    providerIdempotencyKey: string;
    providerMessageId: string | null;
    providerAttemptCount: number;
    manualRetryCount: number;
    leaseGeneration: number | string;
    firstDispatchedAt: Date | string | null;
  }>;
}

export async function processSecurityOutboxBatch(
  workerId: string,
  sender: OutboxEmailSender = resendOutboxSender,
  now = new Date(),
): Promise<number> {
  const claimed = await claimSecurityOutboxBatch(workerId, 10, now);
  let processed = 0;

  for (const row of claimed) {
    const generation = Number(row.leaseGeneration);
    const firstDispatchedMs = row.firstDispatchedAt
      ? new Date(row.firstDispatchedAt).getTime()
      : null;

    if (
      firstDispatchedMs !== null &&
      row.providerMessageId === null &&
      now.getTime() - firstDispatchedMs >= RESEND_IDEMPOTENCY_WINDOW_MS
    ) {
      await db
        .update(securityNotificationOutbox)
        .set({ status: 'delivery_unknown', updatedAt: now })
        .where(
          and(
            eq(securityNotificationOutbox.id, row.id),
            eq(securityNotificationOutbox.status, 'processing'),
            eq(securityNotificationOutbox.lockedBy, workerId),
            eq(securityNotificationOutbox.leaseGeneration, generation),
            gte(securityNotificationOutbox.leaseExpiresAt, now),
          ),
        );
      processed += 1;
      continue;
    }

    const [initiated] = await db
      .update(securityNotificationOutbox)
      .set({
        firstDispatchedAt: sql`COALESCE(${securityNotificationOutbox.firstDispatchedAt}, ${now})`,
        lastDispatchedAt: now,
        providerAttemptCount: sql`${securityNotificationOutbox.providerAttemptCount} + 1`,
        updatedAt: now,
      })
      .where(
        and(
          eq(securityNotificationOutbox.id, row.id),
          eq(securityNotificationOutbox.status, 'processing'),
          eq(securityNotificationOutbox.lockedBy, workerId),
          eq(securityNotificationOutbox.leaseGeneration, generation),
          gte(securityNotificationOutbox.leaseExpiresAt, now),
        ),
      )
      .returning({ providerAttemptCount: securityNotificationOutbox.providerAttemptCount });

    if (!initiated) continue;

    const sendResult = await sender({
      to: row.recipientEmail,
      subject: 'Schoovanta security alert: Backup recovery codes regenerated',
      html: '<p>Your Platform Owner backup recovery codes were regenerated. If you did not perform this action, secure your account immediately.</p>',
      text: 'Your Platform Owner backup recovery codes were regenerated. If you did not perform this action, secure your account immediately.',
      idempotencyKey: row.providerIdempotencyKey,
    });

    const completionNow = new Date();
    if (sendResult.status === 'provider_accepted') {
      await db
        .update(securityNotificationOutbox)
        .set({
          status: 'provider_accepted',
          providerMessageId: sendResult.messageId,
          providerAcceptedAt: completionNow,
          updatedAt: completionNow,
        })
        .where(
          and(
            eq(securityNotificationOutbox.id, row.id),
            eq(securityNotificationOutbox.status, 'processing'),
            eq(securityNotificationOutbox.lockedBy, workerId),
            eq(securityNotificationOutbox.leaseGeneration, generation),
            gte(securityNotificationOutbox.leaseExpiresAt, completionNow),
          ),
        );
    } else if (
      sendResult.status === 'permanent_error' ||
      row.manualRetryCount > 0 ||
      initiated.providerAttemptCount >= MAX_AUTO_DELIVERY_ATTEMPTS
    ) {
      await db
        .update(securityNotificationOutbox)
        .set({
          status: 'failed_terminal',
          lastErrorCode: sendResult.errorCode,
          updatedAt: completionNow,
        })
        .where(
          and(
            eq(securityNotificationOutbox.id, row.id),
            eq(securityNotificationOutbox.status, 'processing'),
            eq(securityNotificationOutbox.lockedBy, workerId),
            eq(securityNotificationOutbox.leaseGeneration, generation),
            gte(securityNotificationOutbox.leaseExpiresAt, completionNow),
          ),
        );
    } else {
      const delay = AUTO_RETRY_DELAYS_MS[Math.min(initiated.providerAttemptCount - 1, 3)]!;
      await db
        .update(securityNotificationOutbox)
        .set({
          status: 'retry_scheduled',
          lastErrorCode: sendResult.errorCode,
          nextAttemptAt: new Date(completionNow.getTime() + delay),
          updatedAt: completionNow,
        })
        .where(
          and(
            eq(securityNotificationOutbox.id, row.id),
            eq(securityNotificationOutbox.status, 'processing'),
            eq(securityNotificationOutbox.lockedBy, workerId),
            eq(securityNotificationOutbox.leaseGeneration, generation),
            gte(securityNotificationOutbox.leaseExpiresAt, completionNow),
          ),
        );
    }
    processed += 1;
  }

  return processed;
}

export async function markOutboxManualReconciledUsedOnlyByTests(
  id: string,
  now = new Date(),
): Promise<boolean> {
  const [row] = await db
    .select({ id: emailDeliveryOutbox.id })
    .from(emailDeliveryOutbox)
    .where(and(eq(emailDeliveryOutbox.id, id), isNotNull(emailDeliveryOutbox.firstDispatchedAt)))
    .limit(1);
  void now;
  return Boolean(row);
}

export async function hasUnscrubbedDeliveredOutboxRows(): Promise<number> {
  const rows = await db
    .select({ id: emailDeliveryOutbox.id })
    .from(emailDeliveryOutbox)
    .where(
      and(
        sql`${emailDeliveryOutbox.status} IN ('provider_accepted', 'delivered', 'failed_terminal')`,
        isNull(emailDeliveryOutbox.encryptedPayload),
      ),
    );
  return rows.length;
}
