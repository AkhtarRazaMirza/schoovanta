import type { EncryptedBlob } from './crypto.js';

export type OutboxStatus =
  | 'pending'
  | 'processing'
  | 'retry_scheduled'
  | 'provider_accepted'
  | 'delivered'
  | 'failed_terminal'
  | 'delivery_unknown';

export interface TotpFactorRecord {
  id: string;
  userId: string;
  status: 'pending' | 'active' | 'revoked';
  keyVersion: string;
  encryptedSecret: string;
  iv: string;
  authTag: string;
  lastVerifiedStep: number;
}

export interface MfaChallengeRecord {
  id: string;
  userId: string;
  factorId: string;
  action: string;
  institutionId: string | null;
  expiresAt: Date;
  consumedAt: Date | null;
}

export interface EmailOutboxRecord {
  id: string;
  invitationId: string;
  recipientEmail: string;
  encryptedPayload: string | null;
  keyVersion: string | null;
  iv: string | null;
  authTag: string | null;
  providerIdempotencyKey: string;
  providerMessageId: string | null;
  status: OutboxStatus;
  claimCount: number;
  providerAttemptCount: number;
  lockedBy: string | null;
  leaseGeneration: number;
  leaseExpiresAt: Date | null;
  firstDispatchedAt: Date | null;
  lastDispatchedAt: Date | null;
  nextAttemptAt: Date;
}

export interface SecurityNotificationRecord {
  id: string;
  userId: string;
  eventType: string;
  recipientEmail: string;
  inAppReadAt: Date | null;
  providerIdempotencyKey: string;
  providerMessageId: string | null;
  status: OutboxStatus;
  claimCount: number;
  providerAttemptCount: number;
  manualRetryCount: number;
  lockedBy: string | null;
  leaseGeneration: number;
  leaseExpiresAt: Date | null;
  firstDispatchedAt: Date | null;
  lastDispatchedAt: Date | null;
  nextAttemptAt: Date;
  lastErrorCode: string | null;
  createdAt: Date;
}

export interface SupportAccessHistoryRecord {
  id: string;
  institutionId: string;
  institutionName: string;
  institutionSlug: string;
  requestedByUserId: string;
  requestedByName: string | null;
  requestedByEmail: string | null;
  recipientUserId: string;
  recipientName: string | null;
  recipientEmail: string | null;
  approvedByOwnerUserId: string | null;
  approvedByOwnerName: string | null;
  approvedByOwnerEmail: string | null;
  supportCaseId: string;
  purpose: string;
  status: string;
  createdAt: Date;
  approvedAt: Date | null;
  startsAt: Date | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
  closedAt: Date | null;
  resources: Array<{ resourceType: string; resourceId: string }>;
}

export interface PlatformAuditEventRecord {
  id: string;
  actorUserId: string | null;
  institutionId: string | null;
  supportAccessGrantId: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

export interface PlatformInstitutionSummary {
  id: string;
  name: string;
  slug: string;
  status: string;
  createdAt: Date;
  studentCount: number;
}

export interface PlatformOverview {
  totalSchools: number;
  activeSchools: number;
  onboardingSchools: number;
  restrictedSchools: number;
  suspendedSchools: number;
  totalStudents: number;
  institutions: PlatformInstitutionSummary[];
}

export interface PlatformRepository {
  hasPlatformRole(userId: string, role: 'platform_owner'): Promise<boolean>;
  getPlatformOverview?(): Promise<PlatformOverview>;
  hasPlatformPermission?(userId: string, permissionCode: string): Promise<boolean>;
  listSupportAccessHistory?(limit: number, offset: number): Promise<SupportAccessHistoryRecord[]>;
  listPlatformAuditEvents?(
    limit: number,
    offset: number,
    includeSensitiveDetails: boolean,
  ): Promise<PlatformAuditEventRecord[]>;
  suspendInstitution?(input: {
    actorUserId: string;
    institutionId: string;
    reason: string;
    incidentRef?: string;
    now: Date;
  }): Promise<'suspended' | 'not_found' | 'already_archived'>;
  restoreInstitution?(input: {
    actorUserId: string;
    institutionId: string;
    reason: string;
    now: Date;
  }): Promise<
    | { ok: true; status: 'active' | 'restricted' }
    | { ok: false; reason: 'not_found' | 'not_suspended' }
  >;
  findUserEmail(userId: string): Promise<string | undefined>;
  findTotpFactorByStatus(
    userId: string,
    status: 'pending' | 'active',
  ): Promise<TotpFactorRecord | undefined>;
  createPendingTotpFactor(
    userId: string,
    encrypted: EncryptedBlob,
    now: Date,
  ): Promise<{ id: string }>;
  activatePendingTotpFactor(input: {
    userId: string;
    factorId: string;
    matchedStep: number;
    batchId: string;
    backupCodeHashes: string[];
    now: Date;
  }): Promise<boolean>;
  createActionMfaChallenge(input: {
    userId: string;
    factorId: string;
    matchedStep: number;
    action: string;
    institutionId: string | null;
    expiresAt: Date;
    now: Date;
  }): Promise<{ challengeId: string } | undefined>;
  consumeMfaChallenge(input: {
    challengeId: string;
    userId: string;
    action: string;
    institutionId: string | null;
    now: Date;
  }): Promise<boolean>;
  consumeBackupCode(userId: string, codeHash: string, now: Date): Promise<boolean>;
  regenerateBackupCodes(input: {
    userId: string;
    factorId: string;
    matchedStep: number;
    batchId: string;
    backupCodeHashes: string[];
    recipientEmail: string;
    providerIdempotencyKey: string;
    now: Date;
  }): Promise<{ ok: true; notificationId: string } | { ok: false }>;
  resetTotpForManualRecovery(input: {
    targetUserId: string;
    reviewerId: string;
    ticketRef: string;
    reason: string;
    now: Date;
  }): Promise<void>;
  listSecurityNotifications(userId: string): Promise<SecurityNotificationRecord[]>;
  requestManualNotificationRetry(input: {
    notificationId: string;
    userId: string;
    now: Date;
  }): Promise<'scheduled' | 'not_found' | 'not_terminal' | 'delivery_unknown' | 'cap_reached'>;
  reconcileOutboxDeliveryUnknown(input: {
    kind: 'email' | 'security';
    outboxId: string;
    actorUserId: string;
    outcome: 'provider_accepted' | 'failed_terminal';
    providerMessageId?: string;
    reason: string;
    now: Date;
  }): Promise<boolean>;
  requestSupportAccessGrant?(input: {
    institutionId: string;
    requestedByUserId: string;
    recipientUserId: string;
    supportCaseId: string;
    purpose: string;
    resources: Array<{ resourceType: string; resourceId: string }>;
  }): Promise<{ grantId: string }>;
  approveSupportAccessGrant?(input: {
    grantId: string;
    approvedByOwnerUserId: string;
    durationMinutes: number;
    now: Date;
  }): Promise<
    | { ok: true; startsAt: Date; expiresAt: Date }
    | { ok: false; reason: 'not_found' | 'invalid_state' | 'duration_exceeded' }
  >;
  revokeSupportAccessGrant?(input: {
    grantId: string;
    revokedByUserId: string;
    reason: string;
    now: Date;
  }): Promise<boolean>;
  approveSupportWriteAction?(input: {
    grantId: string;
    institutionId: string;
    resourceType: string;
    resourceId: string;
    actionCode: string;
    requestedByUserId: string;
    approvedByOwnerUserId: string;
    requestReason: string;
    decisionReason: string;
    now: Date;
  }): Promise<{ approvalId: string } | undefined>;
  resolveSupportAccessContext?(input: {
    grantId: string;
    actorUserId: string;
    institutionId: string;
    supportCaseId: string;
    resourceType: string;
    resourceId: string;
    requestId?: string;
    now: Date;
  }): Promise<Readonly<SupportAccessContext> | undefined>;
  consumeSupportWriteApproval?(input: {
    grantId: string;
    institutionId: string;
    resourceType: string;
    resourceId: string;
    actionCode: string;
    actorUserId: string;
    now: Date;
  }): Promise<{ approvalId: string } | undefined>;
  readAttendanceSessionWithSupportContext?(input: {
    grantId: string;
    actorUserId: string;
    institutionId: string;
    supportCaseId: string;
    sessionId: string;
    requestId: string;
    now: Date;
  }): Promise<
    | {
        ok: true;
        supportContext: Readonly<SupportAccessContext>;
        session: {
          id: string;
          institutionId: string;
          attendanceDate: string;
          status: string;
        };
      }
    | { ok: false; reason: 'support_access_denied' | 'resource_not_found' }
  >;
  updateInstitutionSettingsWithSupportContext?(input: {
    grantId: string;
    actorUserId: string;
    institutionId: string;
    supportCaseId: string;
    excusedEnabled: boolean;
    reason: string;
    requestId: string;
    now: Date;
  }): Promise<
    | {
        ok: true;
        supportContext: Readonly<SupportAccessContext>;
        approvalId: string;
        institutionId: string;
      }
    | {
        ok: false;
        reason: 'support_access_denied' | 'write_approval_required' | 'resource_not_found';
      }
  >;
  approveProductionMigration?(input: {
    actorUserId: string;
    migrationName: string;
    checksum: string;
    now: Date;
  }): Promise<{ approvalEventId: string }>;
  executeProductionMigration?(input: {
    actorUserId: string;
    approvalEventId: string;
    migrationName: string;
    checksum: string;
    now: Date;
  }): Promise<
    | { ok: true; executionEventId: string }
    | {
        ok: false;
        reason:
          | 'approval_not_found'
          | 'self_approval_forbidden'
          | 'checksum_mismatch'
          | 'already_executed';
      }
  >;
}

export interface SupportAccessContext {
  grantId: string;
  institutionId: string;
  recipientUserId: string;
  approvedByOwnerUserId: string;
  supportCaseId: string;
  grantVersion: number;
  expiresAt: Date;
  resourceType: string;
  resourceId: string;
  requestId: string;
}
