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
  roles: string[];
  permissions: string[];
}

export interface SessionLookupResult {
  id: string;
  userId: string;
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

export interface AuthRepository {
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
  findSession(tokenHash: string): Promise<SessionLookupResult | undefined>;
  findSessionById?(sessionId: string): Promise<SessionLookupResult | undefined>;
  createSession(
    userId: string,
    institutionId: string,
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
  createPasswordResetToken(userId: string, tokenHash: string, expiresAt: Date): Promise<void>;
  findPasswordResetToken(tokenHash: string): Promise<{ id: string; userId: string } | undefined>;
  completePasswordReset(
    tokenId: string,
    userId: string,
    passwordHash: string,
    usedAt: Date,
  ): Promise<boolean>;
}
