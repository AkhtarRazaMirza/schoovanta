import { Router } from 'express';
import { sendError, sendSuccess } from '../../http/responses.js';
import {
  createRequireInstitution,
  createRequireSession,
  type AuthenticatedRequest,
} from '../auth/middleware.js';
import { authRepository } from '../auth/repository.js';
import type { AuthRepository } from '../auth/types.js';
import { principalDashboardRepository, schoolOwnerDashboardRepository } from './repository.js';
import type { PrincipalDashboardRepository, SchoolOwnerDashboardRepository } from './types.js';

function institutionLocalDate(timeZone: string, instant = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const byType = new Map(parts.map((part) => [part.type, part.value]));
  return `${byType.get('year')}-${byType.get('month')}-${byType.get('day')}`;
}

export function createDashboardRouter(
  repository: SchoolOwnerDashboardRepository = schoolOwnerDashboardRepository,
  authRepo: AuthRepository = authRepository,
  principalRepo: PrincipalDashboardRepository = principalDashboardRepository,
): Router {
  const router = Router();
  const requireSession = createRequireSession(authRepo);
  const requireInstitution = createRequireInstitution(authRepo);

  router.get('/principal', requireSession, requireInstitution, async (request, response, next) => {
    const auth = (request as AuthenticatedRequest).auth!;
    if (!auth.institution!.roles.includes('principal')) {
      sendError(response, 403, 'FORBIDDEN', 'This overview is available to Principals only.');
      return;
    }
    const permissions = auth.institution!.permissions;
    const requiredPermissions = [
      'academic_session.read',
      'student.read',
      'staff.read',
      'class_section.read',
      'attendance.read',
      'audit.read',
    ];
    const canReadFeeSummary =
      permissions.includes('fee_ledger.read') || permissions.includes('fee_ledger.read.limited');
    if (
      !requiredPermissions.every((permission) => permissions.includes(permission)) ||
      !canReadFeeSummary
    ) {
      sendError(
        response,
        403,
        'DASHBOARD_PERMISSIONS_INCOMPLETE',
        'Your Principal permissions do not include every overview metric.',
      );
      return;
    }
    try {
      const summary = await principalRepo.getSummary({
        institutionId: auth.institution!.id,
        today: institutionLocalDate(auth.institution!.timezone),
      });
      sendSuccess(response, summary);
    } catch (error) {
      next(error);
    }
  });

  router.get(
    '/school-owner',
    requireSession,
    requireInstitution,
    async (request, response, next) => {
      const auth = (request as AuthenticatedRequest).auth!;
      if (!auth.institution!.roles.includes('school_owner')) {
        sendError(response, 403, 'FORBIDDEN', 'This overview is available to School Owners only.');
        return;
      }
      const permissions = auth.institution!.permissions;
      const hasRequiredPermissions =
        ['student.read', 'staff.read', 'fee_ledger.read'].every((permission) =>
          permissions.includes(permission),
        ) &&
        ['attendance.read', 'attendance.read.limited'].some((permission) =>
          permissions.includes(permission),
        );
      if (!hasRequiredPermissions) {
        sendError(
          response,
          403,
          'DASHBOARD_PERMISSIONS_INCOMPLETE',
          'Your School Owner permissions do not include every overview metric.',
        );
        return;
      }
      try {
        const summary = await repository.getSummary({
          institutionId: auth.institution!.id,
          today: institutionLocalDate(auth.institution!.timezone),
        });
        sendSuccess(response, summary);
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
