import type { Request, Response, NextFunction } from 'express';
import { KnowledgeHubError } from '../types/errors.js';
import { HTTP_STATUS } from '../config/constants.js';
import type { ApiError } from '../types/apiResponse.js';
import { failureReason } from '../utils/failureReason.js';

/**
 * Global error handler middleware.
 * Maps typed errors to appropriate HTTP responses.
 * Stack traces stay in the logs. A signed-in request is told the real reason for an unexpected failure; a request
 * that has not signed in gets only the generic line, so internals are never shown to an anonymous caller.
 */
export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof KnowledgeHubError) {
    // 5xx KnowledgeHubErrors (AiError, IntegrationError, BlobStorageError, ...) represent
    // an upstream/dependency failure, not a normal client-facing rejection — log the
    // message so the cause is visible in logs instead of silently returning e.g. a 502.
    if (err.statusCode >= 500) {
      console.error(`[${err.code}]`, err.message);
    }
    const body: ApiError = {
      success: false,
      error: {
        code: err.code,
        message: err.message,
        ...((err.name === 'ValidationError' || err.name === 'ConflictError') && 'fields' in err
          ? { fields: err.fields as Record<string, string> }
          : {}),
      },
    };
    res.status(err.statusCode).json(body);
    return;
  }

  // Unexpected errors — log and return 500
  console.error('[Unhandled error]', err);
  const body: ApiError = {
    success: false,
    error: {
      code: 'INTERNAL_ERROR',
      message: 'userId' in req && typeof req.userId === 'string'
        ? failureReason(err, 'An unexpected error occurred') : 'An unexpected error occurred',
    },
  };
  res.status(HTTP_STATUS.INTERNAL_ERROR).json(body);
}
