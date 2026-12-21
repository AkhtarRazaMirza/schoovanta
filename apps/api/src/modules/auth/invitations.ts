import { createSessionToken, hashSessionToken } from './password.js';

export const INVITATION_TTL_MS = 24 * 60 * 60 * 1000;

export function createInvitationToken(): string {
  return createSessionToken();
}

export function hashInvitationToken(token: string): string {
  return hashSessionToken(token);
}
