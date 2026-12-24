import type { EncryptedBlob } from '../platform/crypto.js';

export interface WorkspaceSummary {
  id: string;
  name: string;
  slug: string;
  status: 'onboarding_pending' | 'active' | 'restricted' | 'suspended' | 'archived';
  workspaceMode: 'active' | 'onboarding_pending' | 'restricted';
}

export interface CreateInstitutionInput {
  actorUserId: string;
  name: string;
  slug: string;
  timezone: string;
  locale: string;
  currency: string;
  invitations: [
    {
      id?: string;
      email: string;
      tokenHash: string;
      encryptedOutbox: EncryptedBlob;
      providerIdempotencyKey: string;
    },
    {
      id?: string;
      email: string;
      tokenHash: string;
      encryptedOutbox: EncryptedBlob;
      providerIdempotencyKey: string;
    },
  ];
  now: Date;
}

export interface InstitutionMembershipListItem {
  id: string;
  userId: string;
  email: string;
  fullName: string;
  status: string;
  joinedAt: Date | null;
  roles: string[];
}

export interface InstitutionsRepository {
  listMemberships(institutionId: string): Promise<InstitutionMembershipListItem[]>;
  createOnboardingInstitution(
    input: CreateInstitutionInput,
  ): Promise<
    | { ok: true; institutionId: string; invitationIds: [string, string] }
    | { ok: false; reason: 'slug_exists' }
  >;
  listMyWorkspaces(userId: string): Promise<WorkspaceSummary[]>;
  getOnboardingStatus(
    institutionId: string,
    userId: string,
  ): Promise<
    | {
        institution: {
          id: string;
          name: string;
          slug: string;
          status: string;
          timezone: string;
          locale: string;
          currency: string;
        };
        mySeatStatus: 'pending' | 'active' | 'vacated' | null;
        seats: Array<{ seatNumber: number; status: 'pending' | 'active' | 'vacated' }>;
      }
    | undefined
  >;
  getRecoveryStatus(
    institutionId: string,
    userId: string,
  ): Promise<
    | {
        institution: { id: string; name: string; slug: string; status: string };
        replacementInvitationStatus: 'pending' | 'accepted' | 'expired' | 'none';
      }
    | undefined
  >;
  createRecoveryOwnerInvitation(input: {
    actorUserId: string;
    institutionId: string;
    invitationId?: string;
    invitedEmail: string;
    tokenHash: string;
    encryptedOutbox: EncryptedBlob;
    providerIdempotencyKey: string;
    now: Date;
  }): Promise<
    | { ok: true; invitationId: string }
    | {
        ok: false;
        reason: 'not_found' | 'not_restricted' | 'no_vacated_seat' | 'duplicate_pending';
      }
  >;
  updateMembershipStatus(input: {
    actorUserId: string;
    institutionId: string;
    membershipId: string;
    action: 'suspend' | 'reactivate' | 'revoke';
    reason: string;
    now: Date;
  }): Promise<
    | { ok: true; institutionStatus: string; membershipStatus: string }
    | { ok: false; reason: 'not_found' | 'invalid_transition' }
  >;
}
