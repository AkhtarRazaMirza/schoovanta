import type { Response } from 'express';

export function sendSuccess(
  response: Response,
  data: unknown,
  status = 200,
  extraMeta: Record<string, unknown> = {},
) {
  response.status(status).json({
    data,
    meta: { requestId: response.locals.requestId, ...extraMeta },
  });
}

export function sendError(
  response: Response,
  status: number,
  code: string,
  message: string,
  details: unknown[] = [],
) {
  response.status(status).json({
    error: { code, message, details, requestId: response.locals.requestId },
  });
}
