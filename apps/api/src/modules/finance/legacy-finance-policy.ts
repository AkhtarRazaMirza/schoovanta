import type { Request, Response } from 'express';
import { sendError } from '../../http/responses.js';

/**
 * Legacy finance endpoints predate DEC-028/DEC-037 and are not a V1 API.
 * Keep this closed until a separately approved release explicitly reclassifies
 * the affected routes and their authorization contract.
 *
 * This is intentionally not controlled by an environment variable: deployment
 * configuration must not be able to re-enable deferred financial workflows.
 */
export function requireLegacyFinanceRelease(_request: Request, response: Response) {
  sendError(
    response,
    404,
    'FEATURE_NOT_AVAILABLE',
    'This finance workflow is not available in the current release.',
  );
}
