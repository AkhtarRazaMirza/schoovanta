import { describe, expect, it } from 'vitest';
import { redactSensitivePlatformAuditMetadata } from '../src/modules/platform/repository.js';

describe('Platform audit visibility', () => {
  it('redacts sensitive MFA, recovery and historical privilege metadata from ordinary audit views', () => {
    const sensitiveMetadata = { targetUserId: 'user-secret', recoveryReason: 'verified offline' };

    for (const action of [
      'platform.mfa.manual_recovery_reset',
      'platform.mfa.backup_codes_regenerated',
      'platform.administrator.created',
      'platform.admin.privileges.updated',
      'platform.institution.recovery_invitation_created',
      'platform.security_policy.updated',
    ]) {
      expect(redactSensitivePlatformAuditMetadata(action, sensitiveMetadata, false)).toEqual({});
      expect(redactSensitivePlatformAuditMetadata(action, sensitiveMetadata, true)).toEqual(
        sensitiveMetadata,
      );
    }
  });

  it('preserves ordinary platform activity metadata for non-sensitive events', () => {
    const metadata = { status: 'suspended', reason: 'incident containment' };
    expect(
      redactSensitivePlatformAuditMetadata('platform.school.suspended', metadata, false),
    ).toEqual(metadata);
  });
});
