import { Router } from 'express';
import { sendError, sendSuccess } from '../../http/responses.js';
import {
  createRequireInstitution,
  createRequireSession,
  type AuthenticatedRequest,
} from '../auth/middleware.js';
import { authRepository } from '../auth/repository.js';
import type { AuthRepository } from '../auth/types.js';
import { administratorDashboardRepository } from './administrator-repository.js';
import type { AdministratorDashboardRepository } from './administrator-types.js';

function institutionLocalDate(timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const byType = new Map(parts.map((part) => [part.type, part.value]));
  return `${byType.get('year')}-${byType.get('month')}-${byType.get('day')}`;
}

export function createAdministratorDashboardRouter(
  repository: AdministratorDashboardRepository = administratorDashboardRepository,
  authRepo: AuthRepository = authRepository,
): Router {
  const router = Router();
  router.get(
    '/overview',
    createRequireSession(authRepo),
    createRequireInstitution(authRepo),
    async (request, response, next) => {
      const auth = (request as AuthenticatedRequest).auth!;
      if (!auth.institution!.roles.includes('school_administrator')) {
        sendError(
          response,
          403,
          'FORBIDDEN',
          'This overview is available to School Administrators only.',
        );
        return;
      }
      const permissions = auth.institution!.permissions;
      const supported = [
        'student.read',
        'staff.read',
        'class_section.read',
        'attendance.read.limited',
        'fee_plan.read',
        'audit.read',
      ];
      if (!supported.some((permission) => permissions.includes(permission))) {
        sendError(
          response,
          403,
          'DASHBOARD_PERMISSIONS_INCOMPLETE',
          'Your permissions do not include overview metrics.',
        );
        return;
      }
      try {
        const summary = await repository.getSummary({
          institutionId: auth.institution!.id,
          today: institutionLocalDate(auth.institution!.timezone),
          permissions,
        });
        sendSuccess(response, summary);
      } catch (error) {
        next(error);
      }
    },
  );
  return router;
}
