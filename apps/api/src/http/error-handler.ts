import type { ErrorRequestHandler } from 'express';
import { logUnhandledError } from './logger.js';
import { sendError } from './responses.js';

export function createErrorHandler(): ErrorRequestHandler {
  return (error: unknown, request, response, next) => {
    if (response.headersSent) {
      next(error);
      return;
    }

    const failure = error as { type?: string };
    const isMalformedJson = failure?.type === 'entity.parse.failed';
    const isPayloadTooLarge = failure?.type === 'entity.too.large';
    const status = isMalformedJson ? 400 : isPayloadTooLarge ? 413 : 500;
    const code = isMalformedJson
      ? 'MALFORMED_JSON'
      : isPayloadTooLarge
        ? 'PAYLOAD_TOO_LARGE'
        : 'INTERNAL_SERVER_ERROR';
    const message = isMalformedJson
      ? 'The request body contains invalid JSON.'
      : isPayloadTooLarge
        ? 'The request payload is too large.'
        : 'An unexpected error occurred.';

    logUnhandledError(error, {
      requestId: response.locals.requestId ?? 'unknown',
      method: request.method,
      route:
        request.route && typeof request.route.path === 'string'
          ? `${request.baseUrl}${request.route.path}`
          : 'unmatched',
      statusCode: status,
    });

    sendError(response, status, code, message);
  };
}
