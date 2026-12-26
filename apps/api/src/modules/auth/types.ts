export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
}

export interface InstitutionAuthContext {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  status?: 'onboarding_pending' | 'active' | 'restricted' | 'suspended' | 'archived';
  roles: string[];
  permissions: string[];
}

export interface SessionLookupResult {
  id: string;
  userId: string;
  activeInstitutionId?: string | null;
  expiresAt: Date;
  revokedAt: Date | null;
  email: string;
  fullName: string;
  isActive?: boolean;
}

export interface RefreshRotationResult {
  status: 'rotated' | 'reused' | 'invalid';
  sessionId?: string;
  userId?: string;
  email?: string;
  fullName?: string;
}

export type InvitationAcceptanceResult =
  | {
      status: 'accepted';
      invitationId: string;
      institutionId: string;
      userId: string;
      intendedRole: string;
      accountCreated: boolean;
    }
  | {
      status:
        | 'invalid'
        | 'expired'
        | 'revoked'
        | 'already_used'
        | 'authentication_required'
        | 'recipient_mismatch'
        | 'account_inactive'
        | 'account_setup_required'
        | 'owner_seat_conflict';
    };

export interface AuthRepository {
  hasPlatformOwnerRole?(userId: string): Promise<boolean>;
  findUserByEmail(email: string): Promise<
    | {
        id: string;
        email: string;
        fullName: string;
        passwordHash: string | null;
        isActive: boolean;
      }
    | undefined
  >;
  findInstitutionContext(
    userId: string,
    institutionSlug: string,
  ): Promise<InstitutionAuthContext | undefined>;
  findInstitutionContextById?(
    userId: string,
    institutionId: string,
    options?: { allowNonActiveStatuses?: Array<'onboarding_pending' | 'restricted'> },
  ): Promise<InstitutionAuthContext | undefined>;
  setSessionActiveInstitution?(
    sessionId: string,
    userId: string,
    institutionId: string,
    now: Date,
  ): Promise<InstitutionAuthContext | undefined>;
  findSession(tokenHash: string): Promise<SessionLookupResult | undefined>;
  findSessionById?(sessionId: string): Promise<SessionLookupResult | undefined>;
  createSession(
    userId: string,
    institutionId: string | null,
    tokenHash: string,
    expiresAt: Date,
  ): Promise<string | void>;
  rotateRefreshToken?(
    currentTokenHash: string,
    nextTokenHash: string,
    nextExpiresAt: Date,
    rotatedAt: Date,
  ): Promise<RefreshRotationResult>;
  revokeSession(sessionId: string, revokedAt: Date): Promise<void>;
  revokeSessionFamily?(sessionId: string, revokedAt: Date): Promise<void>;
  upgradePasswordHashIfUnchanged?(
    userId: string,
    expectedCurrentHash: string,
    nextBcryptHash: string,
  ): Promise<boolean>;
  findPasswordChangeAccount?(
    userId: string,
  ): Promise<
    { id: string; passwordHash: string | null; isActive: boolean; eligible: boolean } | undefined
  >;
  changeOwnPassword?(
    userId: string,
    expectedCurrentHash: string,
    nextPasswordHash: string,
    changedAt: Date,
  ): Promise<boolean>;
  createInvitation?(input: {
    institutionId: string;
    invitedEmail: string;
    intendedRole: 'school_owner' | 'principal' | 'school_administrator' | 'accountant' | 'teacher';
    tokenHash: string;
    createdByUserId: string;
    createdAt: Date;
  }): Promise<string>;
  revokeInvitation?(
    institutionId: string,
    invitationId: string,
    actorUserId: string,
    revokedAt: Date,
  ): Promise<boolean>;
  acceptInvitation?(
    tokenHash: string,
    acceptedAt: Date,
    authenticatedUserId?: string,
    newAccount?: { fullName: string; passwordHash: string },
  ): Promise<InvitationAcceptanceResult>;
  createPasswordResetToken(userId: string, tokenHash: string, expiresAt: Date): Promise<void>;
  findPasswordResetToken(tokenHash: string): Promise<{ id: string; userId: string } | undefined>;
  completePasswordReset(
    tokenId: string,
    userId: string,
    passwordHash: string,
    usedAt: Date,
  ): Promise<boolean>;
}
